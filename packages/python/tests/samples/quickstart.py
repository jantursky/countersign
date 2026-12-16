from langchain_core.messages import AIMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode

from langgraph_countersign import Countersign

cs = Countersign("memory://")  # or "sqlite:///approvals.db", "postgresql://..."


@cs.guard(
    when=lambda args: args["amount"] > 50,
    title="Refund {amount:g} € for order {order_id}",
    editable=["amount"],
    expires="24h",
)
def refund(order_id: str, amount: float) -> str:
    """Refund a customer."""
    return f"Refunded {amount:g} € for order {order_id}"


def agent(state: MessagesState):
    # Your model goes here. This one always wants to refund 180 €.
    call = {"name": "refund", "args": {"order_id": "1042", "amount": 180}, "id": "call_1"}
    return {"messages": [AIMessage("", tool_calls=[call])]}


builder = StateGraph(MessagesState)
builder.add_node("agent", agent)
builder.add_node("tools", ToolNode([refund]))
builder.add_edge(START, "agent")
builder.add_conditional_edges("agent", cs.fan_out("tools"), ["tools", END])
builder.add_edge("tools", END)
graph = builder.compile(checkpointer=InMemorySaver())

config = {"configurable": {"thread_id": "ticket-1042"}}
graph.invoke({"messages": []}, config)  # pauses before the refund

(approval,) = cs.list(["pending"])
print(approval.title)  # Refund 180 € for order 1042

# This is what the Approve button does.
cs.approve(approval.id, version=approval.version, edits={0: {"amount": 120}}, by="marek")
cs.resume(graph, "ticket-1042")

print(graph.get_state(config).values["messages"][-1].content)
# A human reviewer changed the arguments before approving: {"amount": 120.0}
# Refunded 120 € for order 1042

<p align="center">
  <img src="https://raw.githubusercontent.com/jantursky/countersign/main/.github/assets/banner.svg" alt="Countersign: human approvals for langgraph agents" width="420">
</p>

# langgraph-countersign

Human-in-the-loop approvals for LangGraph agents: guard risky tools, let a person edit, approve or reject, keep an audit trail.

[Docs](https://countersign-langgraph-docs.vercel.app) · [Demo](https://countersign-langgraph-demo.vercel.app) · [GitHub](https://github.com/jantursky/countersign)

<p align="center">
  <img src="https://raw.githubusercontent.com/jantursky/countersign/main/.github/assets/walkthrough.gif" alt="An agent pauses before a 180 € refund, a reviewer changes it to 120 € and approves" width="880">
</p>

```sh
pip install langgraph-countersign              # guard, stores (memory, SQLite), resume
pip install "langgraph-countersign[fastapi]"   # + HTTP router for vue-countersign
pip install "langgraph-countersign[postgres]"  # + Postgres store
pip install "langgraph-countersign[langchain]" # + middleware for create_agent
```

Runs as is, no API key:

<!-- sample: packages/python/tests/samples/quickstart.py -->

```python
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
```

To let people decide in a browser, mount the router and use [vue-countersign](https://www.npmjs.com/package/vue-countersign):

```python
app.include_router(cs.router(authorize=current_user, graph=graph), prefix="/approvals")
```

`authorize` is a FastAPI dependency that returns the reviewer's name. It is required.

Guides, API reference and security notes are in the [repository](https://github.com/jantursky/countersign).

## License

MIT

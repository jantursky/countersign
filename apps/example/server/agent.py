"""The support agent: a LangGraph graph with one harmless tool and one guarded tool."""

from typing import Annotated

from langchain_core.tools import tool
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode
from model import SCENARIO, ScriptedModel
from pydantic import Field
from store import ResettableStore

# [wiring]
from langgraph_countersign import Countersign

store = ResettableStore()
cs = Countersign(store)


@cs.guard(
    when=lambda a: a["amount"] > 50,
    title="Refund {amount:g} € for order {order_id}",
    editable=["amount"],
)
def refund(order_id: str, amount: Annotated[float, Field(gt=0, le=180)]) -> str:
    """Refund an order, fully or in part, to the customer's card."""
    return SCENARIO["refund"].replace("{amount}", f"{amount:g}").replace("{order_id}", order_id)


# [/wiring]


@tool
def lookup_order(order_id: str) -> str:
    """Look up an order by its number."""
    summary: str = SCENARIO["order"]["summary"]
    return summary


model = ScriptedModel()


def agent(state: MessagesState) -> MessagesState:
    return {"messages": [model.invoke(state["messages"])]}


# [wiring]
builder = StateGraph(MessagesState)
builder.add_node("agent", agent)
builder.add_node("tools", ToolNode([lookup_order, refund]))
builder.add_edge(START, "agent")
builder.add_conditional_edges("agent", cs.fan_out("tools"), ["tools", END])
builder.add_edge("tools", "agent")
graph = builder.compile(checkpointer=InMemorySaver())
# [/wiring]

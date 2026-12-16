"""Demo backend: the support agent behind the countersign router."""

import threading
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from agent import cs, graph, store
from fastapi import FastAPI
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from langchain_core.runnables import RunnableConfig
from model import SCENARIO

thread_id = ""


def config() -> RunnableConfig:
    return {"configurable": {"thread_id": thread_id}}


def start_run() -> None:
    global thread_id
    store.reset()
    thread_id = f"support-{uuid.uuid4().hex[:8]}"
    message = HumanMessage(SCENARIO["customer"]["message"])
    threading.Thread(
        target=graph.invoke, args=({"messages": [message]}, config()), daemon=True
    ).start()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    start_run()
    yield


def reviewer() -> str:
    # A real app checks its session here and raises HTTPException(401 or 403) otherwise.
    name: str = SCENARIO["reviewer"]
    return name


app = FastAPI(lifespan=lifespan)

# [wiring]
app.include_router(
    cs.router(authorize=reviewer, graph=graph),
    prefix="/api/approvals",
)
# [/wiring]


def describe(message: BaseMessage) -> dict[str, Any]:
    if isinstance(message, ToolMessage):
        return {
            "kind": "tool",
            "callId": message.tool_call_id,
            "text": message.text,
            "failed": message.status == "error",
        }
    if isinstance(message, AIMessage):
        calls = [{"id": c["id"], "name": c["name"], "args": c["args"]} for c in message.tool_calls]
        return {"kind": "agent", "text": message.text, "calls": calls}
    return {"kind": "customer", "text": message.text}


def status(messages: list[BaseMessage]) -> str:
    if cs.list(["pending"], limit=1):
        return "waiting"
    last = messages[-1] if messages else None
    if isinstance(last, AIMessage) and not last.tool_calls:
        return "finished"
    return "running"


@app.get("/api/conversation")
def read_conversation() -> dict[str, Any]:
    messages = graph.get_state(config()).values.get("messages", [])
    return {"status": status(messages), "messages": [describe(m) for m in messages]}


@app.post("/api/reset", status_code=204)
def reset() -> None:
    start_run()

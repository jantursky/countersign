"""Continue LangGraph runs whose approvals have been decided."""

import asyncio
import logging
import threading
from collections import defaultdict
from typing import Any

from langchain_core.messages import AIMessage
from langgraph.graph import END
from langgraph.prebuilt.tool_node import ToolCallWithContext
from langgraph.types import Command, Send, StateSnapshot

from ._core.engine import Engine
from ._core.errors import NotFound
from ._core.models import Status

logger = logging.getLogger("langgraph_countersign")


def fan_out(node: str, messages_key: str = "messages") -> Any:
    def route(state: Any) -> Any:
        messages = state[messages_key] if isinstance(state, dict) else getattr(state, messages_key)
        last = messages[-1]
        if not isinstance(last, AIMessage) or not last.tool_calls:
            return END
        return [
            Send(
                node, ToolCallWithContext(__type="tool_call_with_context", tool_call=c, state=state)
            )
            for c in last.tool_calls
        ]

    return route


class Resumer:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine
        self._locks: defaultdict[str, threading.Lock] = defaultdict(threading.Lock)

    def _ready(self, snapshot: StateSnapshot) -> dict[str, bool]:
        ready = {}
        for pending in snapshot.interrupts:
            value = pending.value
            if not isinstance(value, dict) or "countersign_id" not in value:
                continue
            try:
                approval = self._engine.get(value["countersign_id"])
            except NotFound:
                continue
            if approval.status is not Status.PENDING:
                ready[pending.id] = True
        return ready

    def resume(self, graph: Any, thread_id: str) -> None:
        config = {"configurable": {"thread_id": thread_id}}
        with self._locks[thread_id]:
            while ready := self._ready(graph.get_state(config)):
                graph.invoke(Command(resume=ready), config)

    async def aresume(self, graph: Any, thread_id: str) -> None:
        config = {"configurable": {"thread_id": thread_id}}
        lock = self._locks[thread_id]
        # Polled rather than awaited, so a cancelled caller can never leave the lock taken.
        while not lock.acquire(blocking=False):
            await asyncio.sleep(0.05)
        try:
            while ready := await asyncio.to_thread(self._ready, await graph.aget_state(config)):
                await graph.ainvoke(Command(resume=ready), config)
        finally:
            lock.release()

    def _threads(self) -> list[str]:
        found = self._engine.list([s for s in Status if s is not Status.PENDING], limit=None)
        return list(dict.fromkeys(a.thread_id for a in found if a.thread_id))

    def recover(self, graph: Any) -> list[str]:
        resumed = []
        for thread_id in self._threads():
            config = {"configurable": {"thread_id": thread_id}}
            try:
                snapshot = graph.get_state(config)
                if self._ready(snapshot):
                    self.resume(graph, thread_id)
                elif snapshot.next and not snapshot.interrupts:
                    # The previous process died in the middle of a step.
                    graph.invoke(None, config)
                    self.resume(graph, thread_id)
                else:
                    continue
            except Exception:
                logger.exception("could not recover thread %s", thread_id)
            else:
                resumed.append(thread_id)
        return resumed

    async def arecover(self, graph: Any) -> list[str]:
        resumed = []
        for thread_id in await asyncio.to_thread(self._threads):
            config = {"configurable": {"thread_id": thread_id}}
            try:
                snapshot = await graph.aget_state(config)
                if await asyncio.to_thread(self._ready, snapshot):
                    await self.aresume(graph, thread_id)
                elif snapshot.next and not snapshot.interrupts:
                    await graph.ainvoke(None, config)
                    await self.aresume(graph, thread_id)
                else:
                    continue
            except Exception:
                logger.exception("could not recover thread %s", thread_id)
            else:
                resumed.append(thread_id)
        return resumed

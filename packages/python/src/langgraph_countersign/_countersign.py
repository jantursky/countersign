"""The public entry point."""

import logging
from collections.abc import Callable, Mapping, Sequence
from datetime import timedelta
from typing import TYPE_CHECKING, Any

from langchain_core.tools import BaseTool
from langgraph.types import interrupt

from ._core.engine import Engine
from ._core.models import Approval, Status
from ._gate import Policy, Title, When
from ._guard import GuardedTool, guard_function
from ._resume import Resumer, fan_out

logger = logging.getLogger("langgraph_countersign")

if TYPE_CHECKING:
    from fastapi import APIRouter

    from ._middleware import CountersignMiddleware


class Countersign(Engine):
    """Human approvals for the actions of a LangGraph agent.

    Args:
        store: ``"memory://"``, ``"sqlite:///path.db"``, ``"postgresql://..."`` or a
            :class:`Store` instance.
        on_event: Called after every audit event of a human-facing approval, see
            :func:`webhook`.
        lease: How long one worker may spend on a single action before another worker
            is allowed to take the approval over. Keep it above your slowest action.
    """

    def __init__(self, store: Any = "memory://", **options: Any) -> None:
        super().__init__(store, **options)
        self._resumer = Resumer(self)

    def guard(
        self,
        *,
        when: When | None = None,
        title: Title | None = None,
        editable: Sequence[str] = (),
        expires: str | timedelta | None = None,
    ) -> Callable[[Callable[..., Any]], GuardedTool]:
        """Turn a function into a LangChain tool that waits for approval before it runs.

        Args:
            when: Receives the call's arguments; return False to let the call through
                without asking. Omit it to ask every time. If it raises, nothing runs.
            title: What the reviewer reads. A ``str.format`` template over the arguments,
                or a callable receiving them. Defaults to the tool name.
            editable: Arguments the reviewer may change before approving.
            expires: ``"30m"``, ``"24h"``, ``"7d"`` or a ``timedelta``. After that the call
                is treated as not approved. Omit it to wait forever.
        """
        policy: Policy = {"editable": editable}
        if when is not None:
            policy["when"] = when
        if title is not None:
            policy["title"] = title
        if expires is not None:
            policy["expires"] = expires
        return guard_function(self, policy)

    def middleware(
        self, *, tools: Sequence[BaseTool], policies: Mapping[str, Policy]
    ) -> "CountersignMiddleware":
        """Agent middleware for ``create_agent``. Needs the ``langchain`` extra.

        Args:
            tools: The tools given to ``create_agent``.
            policies: Guard options per tool name. Tools without an entry run unguarded.
        """
        from ._middleware import CountersignMiddleware

        return CountersignMiddleware(self, tools, policies)

    def fan_out(self, node: str, messages_key: str = "messages") -> Any:
        """Conditional edge that runs every tool call of a message as its own task.

        LangGraph re-runs a whole node on resume. Without this, unguarded tools that share
        a ``ToolNode`` call list with a guarded one run again after each decision.
        """
        return fan_out(node, messages_key)

    def wait(self, id: str) -> Approval:
        """Call inside a graph node: pauses the run until the approval is decided.

        Returns the approval once it is no longer pending. Check its ``status`` before
        calling :meth:`execute`.
        """
        approval = self.get(id)
        while approval.status is Status.PENDING:
            interrupt({"type": "countersign", "countersign_id": id, "description": approval.title})
            approval = self.get(id)
        return approval

    def router(
        self, *, authorize: Callable[..., Any], graph: Any = None, poll: float = 1.0
    ) -> "APIRouter":
        """A FastAPI router for listing and deciding approvals. Needs the ``fastapi`` extra.

        Args:
            authorize: A FastAPI dependency that returns the reviewer's name, or raises
                ``HTTPException`` to deny access. It protects every route.
            graph: The compiled graph to resume after a decision. Leave out if your
                application resumes runs itself.
            poll: Seconds between change checks for the live event stream.
        """
        from ._router import build_router

        return build_router(self, authorize, graph, poll)

    def resume(self, graph: Any, thread_id: str) -> None:
        """Continue a thread past every approval that has been decided. Safe to repeat."""
        self._resumer.resume(graph, thread_id)

    async def aresume(self, graph: Any, thread_id: str) -> None:
        """Async version of :meth:`resume`."""
        await self._resumer.aresume(graph, thread_id)

    def recover(self, graph: Any) -> list[str]:
        """Resume every thread that a previous process left behind. Call once at startup.

        Returns the ids of the threads that were continued. A thread that fails is logged
        and skipped. That includes a thread whose worker was killed in the middle of an
        action: its lease has to run out first, so call ``recover`` again later.
        """
        return self._resumer.recover(graph)

    async def arecover(self, graph: Any) -> list[str]:
        """Async version of :meth:`recover`."""
        return await self._resumer.arecover(graph)

    def sweep(self, graph: Any) -> list[str]:
        """Expire overdue approvals and continue the runs that were waiting for them.

        Call it periodically if you use ``expires``. Returns the resumed thread ids.
        """
        self.expire_due()
        resumed = []
        for approval in self.list([Status.EXPIRED], limit=None):
            thread_id = approval.thread_id
            if not thread_id or thread_id in resumed:
                continue
            config = {"configurable": {"thread_id": thread_id}}
            try:
                if not self._resumer._ready(graph.get_state(config)):
                    continue
                self.resume(graph, thread_id)
            except Exception:
                logger.exception("could not resume thread %s", thread_id)
            else:
                resumed.append(thread_id)
        return resumed

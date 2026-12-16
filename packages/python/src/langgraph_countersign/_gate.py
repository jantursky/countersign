"""What happens to one tool call, shared by ``@guard`` and the agent middleware."""

import hashlib
import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, TypedDict

from langchain_core.messages import ToolMessage
from langchain_core.runnables import RunnableConfig
from langgraph.config import get_config
from langgraph.errors import GraphBubbleUp
from langgraph.types import interrupt
from pydantic import BaseModel

from ._core.engine import Engine, parse_expires
from ._core.errors import CountersignError, Refused
from ._core.models import Action, Approval, Status

When = Callable[[dict[str, Any]], bool]
Title = str | Callable[[dict[str, Any]], str]


class Policy(TypedDict, total=False):
    """How one tool is guarded. Every key is optional; an empty policy always asks."""

    when: When
    title: Title
    editable: Sequence[str]
    expires: str | timedelta


@dataclass(frozen=True)
class Gate:
    name: str
    policy: Policy

    def __post_init__(self) -> None:
        unknown = self.policy.keys() - Policy.__optional_keys__
        if unknown:
            raise ValueError(f"unknown policy keys: {', '.join(sorted(unknown))}")
        parse_expires(self.policy.get("expires"))

    def open(
        self,
        engine: Engine,
        args: dict[str, Any],
        tool_call_id: str | None,
        config: RunnableConfig | None,
    ) -> Approval:
        """Find or create the approval for this call, and pause until it is decided."""
        thread_id = _thread_id(config)
        if not tool_call_id:
            raise CountersignError(
                f"{self.name!r} is guarded and can only run as a tool call with an id"
            )
        id = approval_id(thread_id, tool_call_id, self.name, args)
        approval = engine.store.get(id)
        if approval is None:
            approval = self._create(engine, id, args, thread_id)
        approval = engine.get(id)
        # A loop, because a resume is only a hint: the store says whether it is decided.
        while approval.status is Status.PENDING:
            interrupt(
                {
                    "type": "tool_approval",
                    "countersign_id": id,
                    "tool_call_id": tool_call_id,
                    "name": self.name,
                    "args": args,
                    "description": approval.title,
                }
            )
            approval = engine.get(id)
        return approval

    def _create(self, engine: Engine, id: str, args: dict[str, Any], thread_id: str) -> Approval:
        when = self.policy.get("when")
        editable = tuple(f for f in self.policy.get("editable", ()) if f in args)
        actions = [Action(self.name, args, editable=editable)]
        if when is not None and not when(dict(args)):
            # Recorded as well, so that a re-run of the node does not repeat the call.
            return engine._insert(id, actions, self.name, None, thread_id, None, auto=True)
        return engine.propose(
            id,
            actions,
            title=self.title(args),
            thread_id=thread_id,
            expires=self.policy.get("expires"),
        )

    def title(self, args: dict[str, Any]) -> str:
        title = self.policy.get("title", self.name)
        return title(dict(args)) if callable(title) else title.format_map(args)


def validated(schema: type[BaseModel], given: Mapping[str, Any], name: str) -> dict[str, Any]:
    """The arguments as they will be shown, stored and later handed to the tool.

    They are validated again when the tool runs, so a validator or serializer that
    changes values on a second pass would make the tool receive something nobody
    approved. Such a call is refused before anyone is asked. Raises ``ValidationError``
    if the model's arguments are invalid.
    """
    first = schema.model_validate(dict(given))
    args = first.model_dump(mode="json")
    try:
        stable = schema.model_validate(args) == first
    except ValueError:
        stable = False
    if not stable:
        raise CountersignError(
            f"{name!r} cannot be guarded: its arguments change when they are validated twice "
            "(for example a unit-converting validator or a SecretStr). Do the conversion "
            "inside the function instead."
        )
    return args


def raised(error: Exception) -> Exception:
    """What to record when a guarded tool raised: it may have acted, so never retry it."""
    if isinstance(error, GraphBubbleUp | Refused):
        return error
    return Refused(
        f"{type(error).__name__}: {error}. The tool raised, so it may or may not have taken "
        "effect. It will not be retried automatically"
    )


def approval_id(thread_id: str, tool_call_id: str, name: str, args: Mapping[str, Any]) -> str:
    content = json.dumps([thread_id, tool_call_id, name, args], sort_keys=True)
    return "apr_" + hashlib.sha256(content.encode()).hexdigest()[:32]


def _thread_id(config: RunnableConfig | None) -> str:
    try:
        configurable = (config or get_config()).get("configurable", {})
    except RuntimeError:
        configurable = {}
    thread_id = configurable.get("thread_id")
    if not thread_id:
        raise CountersignError(
            "a guarded tool needs a LangGraph run with a checkpointer and a thread_id"
        )
    return str(thread_id)


def denied(approval: Approval, tool_call_id: str, name: str) -> ToolMessage | None:
    if approval.status is Status.REJECTED:
        text = "Not executed. A human reviewer rejected this action."
        if approval.reason:
            text += f" Reason: {approval.reason}"
    elif approval.status is Status.EXPIRED:
        text = "Not executed. Nobody approved this action before the request expired."
    else:
        return None
    return ToolMessage(text, tool_call_id=tool_call_id, name=name, status="error")


def outcome(approval: Approval, tool_call_id: str, name: str) -> ToolMessage:
    if approval.status is Status.FAILED:
        return ToolMessage(
            f"Approved, but the action failed: {approval.error}",
            tool_call_id=tool_call_id,
            name=name,
            status="error",
        )
    result = approval.results[0]
    content = result if isinstance(result, str) else json.dumps(result)
    action = approval.actions[0]
    changed = {k: v for k, v in action.args.items() if action.original_args.get(k) != v}
    if changed:
        content = (
            f"A human reviewer changed the arguments before approving: {json.dumps(changed)}\n"
            f"{content}"
        )
    return ToolMessage(content, tool_call_id=tool_call_id, name=name)


def content_of(result: Any, name: str) -> Any:
    if isinstance(result, ToolMessage):
        return result.content
    # The function has already run. Refused records that, so nothing runs it again.
    raise Refused(
        f"the tool ran, but returned {type(result).__name__}. "
        "Guarded tools must return a value, not a Command"
    )

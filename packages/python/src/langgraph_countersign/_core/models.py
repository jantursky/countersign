"""Data held for every approval."""

from collections.abc import Sequence
from datetime import datetime
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class Status(StrEnum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    EXPIRED = "expired"
    EXECUTING = "executing"
    DONE = "done"
    FAILED = "failed"


EventType = Literal[
    "proposed",
    "revised",
    "approved",
    "rejected",
    "expired",
    "execution_started",
    "action_completed",
    "done",
    "failed",
]


class AuditEvent(BaseModel):
    model_config = ConfigDict(frozen=True)

    type: EventType
    at: datetime
    by: str | None = None
    data: dict[str, Any] = Field(default_factory=dict)


class Action(BaseModel):
    """One side effect waiting for approval.

    ``kind`` selects the handler that will perform it, ``args`` is what it will be called
    with, and ``editable`` names the fields of ``args`` a reviewer may change.
    """

    model_config = ConfigDict(frozen=True, populate_by_name=True)

    kind: str
    args: dict[str, Any]
    original_args: dict[str, Any] = Field(default_factory=dict)
    editable: tuple[str, ...] = ()
    json_schema: dict[str, Any] | None = Field(default=None, alias="schema")

    def __init__(self, kind: str, args: dict[str, Any], /, **data: Any) -> None:
        super().__init__(kind=kind, args=args, **data)

    @classmethod
    def _load(cls, data: Any) -> "Action":
        rest = {k: v for k, v in data.items() if k not in ("kind", "args")}
        return cls(data["kind"], data["args"], **rest)


class Approval(BaseModel):
    """A proposal to run one or more actions, and everything that happened to it."""

    model_config = ConfigDict(frozen=True)

    id: str
    status: Status = Status.PENDING
    version: int = 1
    title: str
    actions: tuple[Action, ...]
    context: dict[str, Any] = Field(default_factory=dict)
    thread_id: str | None = None
    created_at: datetime
    expires_at: datetime | None = None
    decided_at: datetime | None = None
    decided_by: str | None = None
    reason: str | None = None
    error: str | None = None
    events: tuple[AuditEvent, ...] = ()

    # Bookkeeping that is stored but not part of the HTTP representation.
    results: tuple[Any, ...] = ()
    digest: str | None = None
    lease_until: datetime | None = None
    auto: bool = False

    def public(self) -> dict[str, Any]:
        """The JSON representation served by the router (see ``protocol/``)."""
        return self.model_dump(
            mode="json", by_alias=True, exclude={"results", "digest", "lease_until", "auto"}
        )

    def dump(self) -> str:
        return self.model_dump_json(by_alias=True)

    @classmethod
    def load(cls, raw: str) -> "Approval":
        import json

        data = json.loads(raw)
        data["actions"] = [Action._load(a) for a in data["actions"]]
        return cls.model_validate(data)


def with_events(approval: Approval, *events: AuditEvent) -> Sequence[AuditEvent]:
    return (*approval.events, *events)

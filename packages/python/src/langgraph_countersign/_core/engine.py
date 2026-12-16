"""The approval state machine."""

import asyncio
import builtins
import hashlib
import json
import logging
import re
from collections.abc import Awaitable, Callable, Collection, Generator, Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from pydantic import BaseModel, ValidationError

from .errors import Busy, Conflict, InvalidEdit, NotFound, Refused, Tampered
from .models import Action, Approval, AuditEvent, EventType, Status, with_events
from .stores import MemoryStore, PostgresStore, SQLiteStore, Store

logger = logging.getLogger("langgraph_countersign")

Handler = Callable[[dict[str, Any], str], Any]
AsyncHandler = Callable[[dict[str, Any], str], Awaitable[Any]]
EventListener = Callable[[AuditEvent, Approval], None]
Expires = str | timedelta | None
TitleRenderer = Callable[[dict[str, Any]], str]
Edits = Mapping[Any, Mapping[str, Any]]  # keyed by action index, as int or str

_UNITS = {"s": "seconds", "m": "minutes", "h": "hours", "d": "days"}


def parse_expires(value: Expires) -> timedelta | None:
    if value is None:
        return None
    if isinstance(value, str):
        match = re.fullmatch(r"(\d+)([smhd])", value)
        if not match:
            raise ValueError(f"expires must look like '30m', '24h' or '7d', got {value!r}")
        value = timedelta(**{_UNITS[match[2]]: int(match[1])})
    if value <= timedelta(0):
        raise ValueError("expires must be positive")
    return value


def digest(actions: Sequence[Action]) -> str:
    content = [{"kind": a.kind, "args": a.args} for a in actions]
    canonical = json.dumps(content, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def _proposed(actions: Sequence[Action]) -> list[tuple[str, dict[str, Any]]]:
    return [(a.kind, a.original_args) for a in actions]


def store_from_url(url: str) -> Store:
    if url == "memory://":
        return MemoryStore()
    if url.startswith("sqlite:///") and len(url) > len("sqlite:///"):
        return SQLiteStore(url.removeprefix("sqlite:///"))
    if url.startswith(("postgresql://", "postgres://")):
        return PostgresStore(url)
    raise ValueError("store must be 'memory://', 'sqlite:///<path>' or 'postgresql://...'")


class Engine:
    def __init__(
        self,
        store: Store | str = "memory://",
        *,
        on_event: EventListener | None = None,
        lease: timedelta = timedelta(minutes=5),
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self.store: Store = store_from_url(store) if isinstance(store, str) else store
        self._on_event = on_event
        self._lease = lease
        self._clock = clock
        self._validators: dict[str, type[BaseModel]] = {}
        self._titles: dict[str, TitleRenderer] = {}

    def register(
        self, kind: str, schema: type[BaseModel], *, title: TitleRenderer | None = None
    ) -> None:
        """Declare the argument model of an action kind.

        Reviewer edits are validated against it. Edits to a kind with no registered
        model are refused. With ``title``, an approval of a single action of this kind gets
        its title rendered again from the edited arguments.
        """
        self._validators[kind] = schema
        if title is not None:
            self._titles[kind] = title

    def propose(
        self,
        id: str,
        actions: Sequence[Action],
        *,
        title: str,
        context: Mapping[str, Any] | None = None,
        thread_id: str | None = None,
        expires: Expires = None,
    ) -> Approval:
        """Create a pending approval. Calling again with the same id returns the existing one."""
        return self._insert(id, actions, title, context, thread_id, expires, auto=False)

    def _insert(
        self,
        id: str,
        actions: Sequence[Action],
        title: str,
        context: Mapping[str, Any] | None,
        thread_id: str | None,
        expires: Expires,
        *,
        auto: bool,
    ) -> Approval:
        prepared = self._prepare(actions)
        ttl = parse_expires(expires)
        now = self._clock()
        event = AuditEvent(type="proposed", at=now)
        fresh = Approval(
            id=id,
            title=title,
            actions=prepared,
            context=dict(context or {}),
            thread_id=thread_id,
            created_at=now,
            expires_at=None if ttl is None else now + ttl,
            events=(event,),
            auto=auto,
        )
        if auto:
            fresh = fresh.model_copy(update={"status": Status.APPROVED, "digest": digest(prepared)})
        stored = self.store.insert(fresh)
        if _proposed(stored.actions) != _proposed(prepared):
            raise Conflict(f"approval {id!r} already exists with different actions")
        if stored == fresh and not auto:
            self._emit(event, stored)
        return stored

    def _prepare(self, actions: Sequence[Action]) -> tuple[Action, ...]:
        if not actions:
            raise ValueError("an approval needs at least one action")
        prepared = []
        for action in actions:
            args = json.loads(json.dumps(action.args, allow_nan=False))
            unknown = set(action.editable) - args.keys()
            if unknown:
                raise ValueError(f"editable fields not in args: {', '.join(sorted(unknown))}")
            schema = action.json_schema
            validator = self._validators.get(action.kind)
            if schema is None and validator is not None:
                schema = validator.model_json_schema()
            prepared.append(
                Action(
                    action.kind, args, original_args=args, editable=action.editable, schema=schema
                )
            )
        return tuple(prepared)

    def get(self, id: str) -> Approval:
        approval = self.store.get(id)
        if approval is None:
            raise NotFound(f"no approval {id!r}")
        return self._current(approval)

    def list(
        self, status: Collection[Status | str] | None = None, limit: int | None = 100
    ) -> list[Approval]:
        """Approvals that were put in front of a human, newest first."""
        statuses = None if status is None else {Status(s) for s in status}
        if statuses is None or Status.EXPIRED in statuses:
            self.expire_due()
        found = [self._current(a) for a in self.store.list(statuses, limit)]
        return [a for a in found if statuses is None or a.status in statuses]

    def expire_due(self) -> "builtins.list[Approval]":
        """Mark every pending approval that is past its deadline as expired."""
        pending = self.store.list({Status.PENDING})
        current = [self._current(a) for a in pending]
        return [a for a in current if a.status is Status.EXPIRED]

    def _current(self, approval: Approval) -> Approval:
        while (
            approval.status is Status.PENDING
            and approval.expires_at is not None
            and approval.expires_at <= self._clock()
        ):
            event = AuditEvent(type="expired", at=self._clock())
            expired = self._next(approval, event, status=Status.EXPIRED, decided_at=event.at)
            if self.store.replace(expired, approval.version):
                self._emit(event, expired)
                return expired
            reread = self.store.get(approval.id)
            assert reread is not None
            approval = reread
        return approval

    def revise(
        self,
        id: str,
        *,
        version: int,
        actions: Sequence[Action],
        title: str | None = None,
        context: Mapping[str, Any] | None = None,
    ) -> Approval:
        """Replace the actions of a pending approval. It stays pending, at a new version."""
        prepared = self._prepare(actions)
        current = self._pending(id, version)
        event = AuditEvent(type="revised", at=self._clock())
        return self._save(
            current,
            event,
            actions=prepared,
            title=current.title if title is None else title,
            context=current.context if context is None else dict(context),
        )

    def approve(
        self, id: str, *, version: int, by: str | None = None, edits: Edits | None = None
    ) -> Approval:
        """Approve what the reviewer saw at ``version``, with their edits applied."""
        current = self._pending(id, version)
        actions, changes = self._apply(current.actions, edits or {})
        event = AuditEvent(
            type="approved", at=self._clock(), by=by, data={"edits": changes} if changes else {}
        )
        return self._save(
            current,
            event,
            status=Status.APPROVED,
            title=self._retitle(current, actions) if changes else current.title,
            actions=actions,
            digest=digest(actions),
            decided_at=event.at,
            decided_by=by,
        )

    def _retitle(self, current: Approval, actions: tuple[Action, ...]) -> str:
        render = self._titles.get(actions[0].kind) if len(actions) == 1 else None
        return current.title if render is None else render(dict(actions[0].args))

    def reject(self, id: str, *, version: int, by: str | None = None, reason: str = "") -> Approval:
        current = self._pending(id, version)
        event = AuditEvent(type="rejected", at=self._clock(), by=by, data={"reason": reason})
        return self._save(
            current,
            event,
            status=Status.REJECTED,
            decided_at=event.at,
            decided_by=by,
            reason=reason,
        )

    def _apply(
        self, actions: tuple[Action, ...], edits: Edits
    ) -> tuple[tuple[Action, ...], dict[str, Any]]:
        result = list(actions)
        changes: dict[str, Any] = {}
        seen: set[int] = set()
        for key, fields in edits.items():
            if not re.fullmatch(r"0|[1-9][0-9]*", str(key)) or int(key) >= len(actions):
                raise InvalidEdit(f"there is no action {key}")
            index = int(key)
            if index in seen:
                raise InvalidEdit(f"action {index} is edited twice")
            seen.add(index)
            action = actions[index]
            locked = fields.keys() - set(action.editable)
            if locked:
                raise InvalidEdit(f"not editable: {', '.join(sorted(locked))}")
            if not fields:
                continue
            validator = self._validators.get(action.kind)
            if validator is None:
                raise InvalidEdit(f"no schema is registered for {action.kind!r}")
            try:
                valid = validator.model_validate(
                    {**action.args, **fields}, by_alias=True, by_name=True
                ).model_dump(mode="json")
            except ValidationError as e:
                problems = "; ".join(
                    f"{'.'.join(map(str, err['loc'])) or action.kind}: {err['msg']}"
                    for err in e.errors()
                )
                raise InvalidEdit(problems) from None
            args = {**action.args, **{name: valid[name] for name in fields}}
            if (
                validator.model_validate(args, by_alias=True, by_name=True).model_dump(mode="json")
                != args
            ):
                raise InvalidEdit(
                    f"{action.kind!r} transforms its arguments during validation, "
                    "so an edited value would not run as shown"
                )
            diff = {
                name: {"from": action.args[name], "to": args[name]}
                for name in fields
                if args[name] != action.args[name]
            }
            if diff:
                changes[str(index)] = diff
            result[index] = action.model_copy(update={"args": args})
        return tuple(result), changes

    def execute(self, id: str, handlers: Mapping[str, Handler]) -> Approval:
        """Run the approved actions in order and record each result.

        Only one worker runs an approval at a time; a second one gets ``Busy``. A handler
        raising ``Refused`` ends the approval as failed. Any other exception propagates and
        calling ``execute`` again resumes at the first unfinished action.

        Each handler is called with the approved arguments and a key that stays the same
        across retries.
        """
        steps = self._execution(id, handlers.keys())
        step = next(steps)
        while isinstance(step, tuple):
            action, key = step
            try:
                result = handlers[action.kind](action.args, key)
            except BaseException as e:
                step = steps.throw(e)
            else:
                step = steps.send(result)
        return step

    async def aexecute(self, id: str, handlers: Mapping[str, AsyncHandler]) -> Approval:
        """Like :meth:`execute`, for async handlers. Store access runs in a worker thread."""
        steps = self._execution(id, handlers.keys())
        step = await asyncio.to_thread(next, steps)
        while isinstance(step, tuple):
            action, key = step
            try:
                result = await handlers[action.kind](action.args, key)
            except BaseException as e:
                # Not in a thread: a cancelled task must still release its lease.
                step = steps.throw(e)
            else:
                step = await asyncio.to_thread(steps.send, result)
        return step

    def _execution(
        self, id: str, kinds: Collection[str]
    ) -> Generator["tuple[Action, str] | Approval", Any, None]:
        current = self.get(id)
        if current.status in (Status.DONE, Status.FAILED):
            yield current
            return
        if current.status not in (Status.APPROVED, Status.EXECUTING):
            raise Conflict(f"cannot execute a {current.status} approval")
        if digest(current.actions) != current.digest:
            raise Tampered(f"actions of {id!r} changed after they were approved")
        missing = {a.kind for a in current.actions} - set(kinds)
        if missing:
            raise ValueError(f"no handler for: {', '.join(sorted(missing))}")
        now = self._clock()
        if current.lease_until is not None and current.lease_until > now:
            raise Busy(f"approval {id!r} is being executed by another worker")

        started = (
            ()
            if current.status is Status.EXECUTING
            else (AuditEvent(type="execution_started", at=now),)
        )
        current = self._save(
            current, *started, status=Status.EXECUTING, lease_until=now + self._lease
        )

        for index in range(len(current.results), len(current.actions)):
            action = current.actions[index]
            try:
                result = yield action, f"{id}:{index}"
            except Refused as e:
                event = AuditEvent(
                    type="failed", at=self._clock(), data={"index": index, "kind": action.kind}
                )
                yield self._save(
                    current,
                    event,
                    status=Status.FAILED,
                    lease_until=None,
                    error=f"{action.kind}: {e}",
                )
                return
            except BaseException:
                self._save(current, lease_until=None)
                raise
            event = AuditEvent(
                type="action_completed",
                at=self._clock(),
                data={"index": index, "kind": action.kind},
            )
            current = self._save(
                current,
                event,
                results=(*current.results, json.loads(json.dumps(result, default=str))),
                lease_until=self._clock() + self._lease,
            )

        yield self._save(
            current,
            AuditEvent(type="done", at=self._clock()),
            status=Status.DONE,
            lease_until=None,
        )

    def _pending(self, id: str, version: int) -> Approval:
        current = self.get(id)
        if current.status is not Status.PENDING:
            raise Conflict(f"approval is already {current.status}")
        if current.version != version:
            raise Conflict(f"approval is at version {current.version}, not {version}")
        return current

    @staticmethod
    def _next(current: Approval, *events: AuditEvent, **changes: Any) -> Approval:
        return current.model_copy(
            update={
                **changes,
                "version": current.version + 1,
                "events": with_events(current, *events),
            }
        )

    def _save(self, current: Approval, *events: AuditEvent, **changes: Any) -> Approval:
        new = self._next(current, *events, **changes)
        if not self.store.replace(new, current.version):
            raise Conflict("approval was changed concurrently")
        for event in events:
            self._emit(event, new)
        return new

    def _emit(self, event: AuditEvent, approval: Approval) -> None:
        if self._on_event is not None and not approval.auto:
            # The event is already stored. A broken listener must not undo or block anything.
            try:
                self._on_event(event, approval)
            except Exception:
                logger.exception("countersign event listener failed on %s", event.type)


__all__ = ["AsyncHandler", "Edits", "Engine", "EventListener", "EventType", "Expires", "Handler"]

"""State machine tests, run against every store. Postgres needs COUNTERSIGN_TEST_POSTGRES_URL."""

import ast
import asyncio
import os
import sys
import threading
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from pydantic import BaseModel, Field

import langgraph_countersign as lc
from langgraph_countersign import Action, Countersign, Status

POSTGRES = os.environ.get("COUNTERSIGN_TEST_POSTGRES_URL")


@pytest.fixture(params=["memory", "sqlite", "postgres"])
def store(request, tmp_path):
    if request.param == "memory":
        yield lc.MemoryStore()
    elif request.param == "sqlite":
        yield lc.SQLiteStore(str(tmp_path / "approvals.db"))
    else:
        if not POSTGRES:
            pytest.skip("COUNTERSIGN_TEST_POSTGRES_URL is not set")
        import psycopg

        with psycopg.connect(POSTGRES) as conn:
            conn.execute("DROP TABLE IF EXISTS countersign_approvals")
        pg = lc.PostgresStore(POSTGRES)
        yield pg
        pg.close()


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 1, 1, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now


class Pay(BaseModel):
    amount: float = Field(gt=0, le=500)
    order: str


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def cs(store, clock):
    c = Countersign(store, clock=clock)
    c.register("pay", Pay)
    return c


def propose(cs: Countersign, **kwargs: Any):
    actions = [
        Action("pay", {"amount": 180, "order": "1042"}, editable=("amount",)),
        Action("notify", {"text": "paid"}),
    ]
    return cs.propose(str(uuid.uuid4()), actions, title="Refund", **kwargs)


def recorder(fail: dict[str, BaseException] | None = None):
    calls: list[Any] = []

    def make(kind: str):
        def run(args: dict[str, Any], key: str) -> Any:
            calls.append((kind, args, key))
            if fail and kind in fail:
                raise fail.pop(kind)
            return {"did": kind}

        return run

    return calls, {"pay": make("pay"), "notify": make("notify")}


def test_nothing_runs_while_pending(cs):
    a = propose(cs)
    calls, handlers = recorder()
    with pytest.raises(lc.Conflict):
        cs.execute(a.id, handlers)
    assert calls == []


def test_nothing_runs_after_reject(cs):
    a = propose(cs)
    rejected = cs.reject(a.id, version=1, by="ann", reason="no")
    assert (rejected.status, rejected.reason, rejected.decided_by) == (
        Status.REJECTED,
        "no",
        "ann",
    )
    with pytest.raises(lc.Conflict):
        cs.execute(a.id, recorder()[1])


def test_approve_and_execute_in_order(cs):
    a = propose(cs)
    cs.approve(a.id, version=1)
    calls, handlers = recorder()
    done = cs.execute(a.id, handlers)
    assert done.status is Status.DONE
    assert done.results == ({"did": "pay"}, {"did": "notify"})
    assert [(k, key) for k, _, key in calls] == [("pay", f"{a.id}:0"), ("notify", f"{a.id}:1")]
    assert cs.execute(a.id, handlers) == done
    assert len(calls) == 2


def test_propose_is_idempotent(cs):
    a = propose(cs)
    assert propose_again(cs, a) == a


def propose_again(cs: Countersign, a: lc.Approval) -> lc.Approval:
    actions = [Action(x.kind, x.original_args, editable=x.editable) for x in a.actions]
    return cs.propose(a.id, actions, title="other")


def test_an_id_cannot_be_reused_for_a_different_request(cs):
    a = propose(cs)
    with pytest.raises(lc.Conflict, match="different actions"):
        cs.propose(a.id, [Action("pay", {"amount": 1000, "order": "x"})], title="other")


def test_proposing_again_after_an_edit_returns_the_approval(cs):
    a = propose(cs)
    approved = cs.approve(a.id, version=1, edits={0: {"amount": 120}})
    assert propose_again(cs, a) == approved


def test_a_listener_that_raises_blocks_nothing(store, caplog):
    def broken(*_: Any) -> None:
        raise RuntimeError("listener bug")

    c = Countersign(store, on_event=broken)
    a = c.propose(str(uuid.uuid4()), [Action("pay", {})], title="x")
    c.approve(a.id, version=1)
    assert c.execute(a.id, {"pay": lambda *_: "ok"}).status is Status.DONE
    assert "event listener failed" in caplog.text


def test_audit_trail(cs):
    a = propose(cs)
    cs.approve(a.id, version=1, by="ann", edits={0: {"amount": 120}})
    done = cs.execute(a.id, recorder()[1])
    assert [e.type for e in done.events] == [
        "proposed",
        "approved",
        "execution_started",
        "action_completed",
        "action_completed",
        "done",
    ]
    assert done.events[1].by == "ann"
    assert done.events[1].data == {"edits": {"0": {"amount": {"from": 180, "to": 120.0}}}}
    assert done.actions[0].original_args["amount"] == 180


@pytest.mark.parametrize(
    ("edits", "message"),
    [
        ({0: {"order": "9"}}, "not editable"),
        ({1: {"text": "hi"}}, "not editable"),
        ({0: {"amount": 9000}}, "less than or equal"),
        ({0: {"amount": "lots"}}, "valid number"),
        ({5: {"amount": 1}}, "no action 5"),
        ({"-1": {"amount": 1}}, "no action -1"),
        ({0: {"amount": 1}, "0": {"amount": 2}}, "edited twice"),
    ],
)
def test_bad_edits_are_refused(cs, edits, message):
    a = propose(cs)
    with pytest.raises(lc.InvalidEdit, match=message):
        cs.approve(a.id, version=1, edits=edits)
    assert cs.get(a.id).status is Status.PENDING


def test_edit_without_registered_schema_is_refused(cs):
    a = cs.propose("x", [Action("mail", {"body": "hi"}, editable=("body",))], title="Mail")
    with pytest.raises(lc.InvalidEdit, match="no schema"):
        cs.approve("x", version=a.version, edits={0: {"body": "bye"}})


def test_empty_and_unchanged_edits(cs):
    a = propose(cs)
    approved = cs.approve(a.id, version=1, edits={0: {"amount": 180}, 1: {}})
    assert approved.events[-1].data == {}


def test_schema_is_exposed_for_the_ui(cs):
    a = propose(cs)
    assert a.actions[0].json_schema == Pay.model_json_schema()
    assert a.actions[1].json_schema is None


def test_propose_validates_its_input(cs):
    with pytest.raises(ValueError, match="at least one"):
        cs.propose("a", [], title="x")
    with pytest.raises(ValueError, match="not in args"):
        cs.propose("a", [Action("pay", {}, editable=("amount",))], title="x")
    with pytest.raises(ValueError):
        cs.propose("a", [Action("pay", {"amount": float("nan")})], title="x")


def test_stale_version_cannot_approve(cs):
    a = propose(cs)
    revised = cs.revise(
        a.id, version=1, actions=[Action("pay", {"amount": 5, "order": "1"})], context={"n": 1}
    )
    assert (revised.version, revised.title, revised.context) == (2, "Refund", {"n": 1})
    with pytest.raises(lc.Conflict, match="version 2"):
        cs.approve(a.id, version=1)


def test_revise_can_rename(cs):
    a = propose(cs)
    revised = cs.revise(a.id, version=1, actions=a.actions, title="New")
    assert revised.title == "New"


def test_double_approve(cs):
    a = propose(cs)
    cs.approve(a.id, version=1)
    with pytest.raises(lc.Conflict, match="already approved"):
        cs.approve(a.id, version=1)


def test_only_one_of_many_simultaneous_decisions_wins(cs):
    a = propose(cs)
    barrier = threading.Barrier(8)
    outcomes: list[str] = []

    def decide(i: int) -> None:
        barrier.wait()
        try:
            (cs.approve if i % 2 else cs.reject)(a.id, version=1)
            outcomes.append("won")
        except lc.Conflict:
            outcomes.append("conflict")

    threads = [threading.Thread(target=decide, args=(i,)) for i in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(outcomes) == ["conflict"] * 7 + ["won"]


def test_overlapping_execute_runs_the_handler_once(cs):
    a = propose(cs)
    cs.approve(a.id, version=1)
    entered, release = threading.Event(), threading.Event()
    calls: list[str] = []

    def pay(_args: Any, key: str) -> str:
        calls.append(key)
        entered.set()
        assert release.wait(5)
        return "ok"

    handlers = {"pay": pay, "notify": lambda *_: "ok"}
    worker = threading.Thread(target=cs.execute, args=(a.id, handlers))
    worker.start()
    assert entered.wait(5)
    with pytest.raises(lc.Busy):
        cs.execute(a.id, handlers)
    release.set()
    worker.join()
    assert calls == [f"{a.id}:0"]
    assert cs.get(a.id).status is Status.DONE


def test_an_expired_lease_can_be_taken_over(cs, clock):
    a = propose(cs)
    approved = cs.approve(a.id, version=1)
    dead = approved.model_copy(
        update={"status": Status.EXECUTING, "version": 3, "lease_until": clock.now}
    )
    assert cs.store.replace(dead, 2)
    clock.now += timedelta(seconds=1)
    assert cs.execute(a.id, recorder()[1]).status is Status.DONE


def test_changed_content_is_not_executed(cs):
    a = propose(cs)
    approved = cs.approve(a.id, version=1)
    changed = approved.model_copy(
        update={"version": 3, "actions": (Action("pay", {"amount": 5000, "order": "1"}),)}
    )
    assert cs.store.replace(changed, 2)
    calls, handlers = recorder()
    with pytest.raises(lc.Tampered):
        cs.execute(a.id, handlers)
    assert calls == []


def test_missing_handler(cs):
    a = propose(cs)
    cs.approve(a.id, version=1)
    with pytest.raises(ValueError, match="no handler for: notify"):
        cs.execute(a.id, {"pay": lambda *_: None})


def test_refusal_skips_the_rest(cs):
    a = propose(cs)
    cs.approve(a.id, version=1)
    calls, handlers = recorder(fail={"pay": lc.Refused("no funds")})
    failed = cs.execute(a.id, handlers)
    assert (failed.status, failed.error) == (Status.FAILED, "pay: no funds")
    assert [k for k, _, _ in calls] == ["pay"]


def test_retry_resumes_at_the_unfinished_action(cs):
    a = propose(cs)
    cs.approve(a.id, version=1)
    calls, handlers = recorder(fail={"notify": ConnectionError("down")})
    with pytest.raises(ConnectionError):
        cs.execute(a.id, handlers)
    assert cs.get(a.id).status is Status.EXECUTING
    assert cs.execute(a.id, handlers).status is Status.DONE
    assert [k for k, _, _ in calls] == ["pay", "notify", "notify"]


def test_async_execute(cs):
    a = propose(cs)
    cs.approve(a.id, version=1)
    calls: list[str] = []

    async def handler(_args: Any, key: str) -> str:
        calls.append(key)
        return "ok"

    done = asyncio.run(cs.aexecute(a.id, {"pay": handler, "notify": handler}))
    assert done.status is Status.DONE and len(calls) == 2


def test_cancelled_async_execute_releases_the_lease(cs):
    a = propose(cs)
    cs.approve(a.id, version=1)

    async def scenario() -> None:
        entered = asyncio.Event()

        async def slow(*_: Any) -> None:
            entered.set()
            await asyncio.sleep(30)

        task = asyncio.create_task(cs.aexecute(a.id, {"pay": slow, "notify": slow}))
        await entered.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(scenario())
    assert cs.get(a.id).lease_until is None


def test_expiry(cs, clock):
    a = propose(cs, expires="24h")
    clock.now += timedelta(hours=23)
    assert cs.get(a.id).status is Status.PENDING
    clock.now += timedelta(hours=1)
    with pytest.raises(lc.Conflict, match="already expired"):
        cs.approve(a.id, version=1)
    expired = cs.get(a.id)
    assert expired.status is Status.EXPIRED
    assert [e.type for e in expired.events] == ["proposed", "expired"]


def test_listing_expires_what_is_due(cs, clock):
    a = propose(cs, expires=timedelta(minutes=1))
    clock.now += timedelta(minutes=2)
    assert cs.list(["pending"]) == []
    assert [x.id for x in cs.list(["expired"])] == [a.id]


def test_expiry_loses_cleanly_to_a_concurrent_decision(cs, clock, monkeypatch):
    a = propose(cs, expires="1m")
    stale = cs.store.get(a.id)
    decided = cs.approve(a.id, version=1)
    clock.now += timedelta(minutes=2)
    assert cs._current(stale) == decided


@pytest.mark.parametrize("value", ["soon", "0h", timedelta(0)])
def test_bad_expiry(cs, value):
    with pytest.raises(ValueError, match="expires"):
        propose(cs, expires=value)


def test_list_newest_first_with_filter_and_limit(cs, clock):
    first = propose(cs)
    clock.now += timedelta(seconds=1)
    second = propose(cs)
    cs.reject(first.id, version=1)
    assert [a.id for a in cs.list()] == [second.id, first.id]
    assert [a.id for a in cs.list(limit=1)] == [second.id]
    assert [a.id for a in cs.list([Status.REJECTED])] == [first.id]


def test_revision_grows_on_writes_only(cs):
    before = cs.store.revision()
    a = propose(cs)
    after = cs.store.revision()
    assert after > before
    cs.get(a.id)
    assert cs.store.revision() == after
    assert not cs.store.replace(a, 99)
    assert cs.store.revision() == after
    cs.reject(a.id, version=1)
    assert cs.store.revision() > after


def test_unknown_id(cs):
    with pytest.raises(lc.NotFound):
        cs.get("nope")
    assert not cs.store.replace(
        lc.Approval(id="nope", title="x", actions=(), created_at=datetime.now(UTC)), 1
    )


def test_store_urls(tmp_path):
    assert isinstance(Countersign("memory://").store, lc.MemoryStore)
    assert isinstance(Countersign(f"sqlite:///{tmp_path}/a.db").store, lc.SQLiteStore)
    with pytest.raises(ValueError, match="store must be"):
        Countersign("redis://nope")


@pytest.mark.skipif(not POSTGRES, reason="COUNTERSIGN_TEST_POSTGRES_URL is not set")
def test_postgres_url():
    store = Countersign(POSTGRES).store
    assert isinstance(store, lc.PostgresStore)
    store.close()


def test_core_is_framework_agnostic():
    allowed = sys.stdlib_module_names | {"pydantic", "psycopg_pool"}
    core = Path(lc.__file__).parent / "_core"
    for file in core.rglob("*.py"):
        for node in ast.walk(ast.parse(file.read_text())):
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0:
                names = [node.module or ""]
            else:
                continue
            for name in names:
                assert name.split(".")[0] in allowed, f"{file.name} imports {name}"

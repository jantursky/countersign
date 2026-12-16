"""Pause, kill the process, decide, resume in a new one."""

import asyncio
import signal
import subprocess
import sys
import textwrap
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph
from typing_extensions import TypedDict

from langgraph_countersign import Action, Countersign, Status

APP = """
import os, signal, sqlite3, sys
from pathlib import Path
from langchain_core.messages import AIMessage
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode
from langgraph_countersign import Countersign

directory, step = Path(sys.argv[1]), sys.argv[2]
cs = Countersign(f"sqlite:///{directory}/approvals.db")

@cs.guard(editable=["amount"])
def refund(amount: float) -> str:
    "Refund."
    with open(directory / "refunds.txt", "a") as f:
        f.write(f"{amount:g}\\n")
    return "ok"

def agent(state):
    return {"messages": [AIMessage("", tool_calls=[
        {"name": "refund", "args": {"amount": 180}, "id": "c1"}])]}

g = StateGraph(MessagesState)
g.add_node("agent", agent)
g.add_node("tools", ToolNode([refund]))
g.add_edge(START, "agent"); g.add_edge("agent", "tools"); g.add_edge("tools", END)
graph = g.compile(checkpointer=SqliteSaver(
    sqlite3.connect(directory / "checkpoints.db", check_same_thread=False)))
config = {"configurable": {"thread_id": "ticket-1"}}
if step == "start":
    graph.invoke({"messages": []}, config)
    os.kill(os.getpid(), signal.SIGKILL)
else:
    print(cs.recover(graph))
"""


@pytest.mark.skipif(sys.platform == "win32", reason="uses SIGKILL")
def test_survives_a_killed_process(tmp_path: Path) -> None:
    script = tmp_path / "app.py"
    script.write_text(textwrap.dedent(APP))
    run = [sys.executable, str(script), str(tmp_path)]

    first = subprocess.run([*run, "start"], capture_output=True, timeout=60)
    assert first.returncode == -signal.SIGKILL, first.stderr
    refunds = tmp_path / "refunds.txt"
    assert not refunds.exists()

    cs = Countersign(f"sqlite:///{tmp_path}/approvals.db")
    (pending,) = cs.list(["pending"])
    cs.approve(pending.id, version=1, by="ann")

    second = subprocess.run([*run, "recover"], capture_output=True, text=True, timeout=60)
    assert second.returncode == 0, second.stderr
    assert "ticket-1" in second.stdout
    assert refunds.read_text() == "180\n"

    third = subprocess.run([*run, "recover"], capture_output=True, text=True, timeout=60)
    assert third.stdout.strip() == "[]"
    assert refunds.read_text() == "180\n"


class State(TypedDict, total=False):
    done: bool


CONFIG = {"configurable": {"thread_id": "t1"}}


def explicit(cs: Countersign, ran: list[Any], crash: list[bool]) -> Any:
    def propose(_state: State) -> State:
        cs.propose("p1", [Action("pay", {"amount": 1})], title="Pay", thread_id="t1", expires="1h")
        return {}

    def approval(_state: State) -> State:
        cs.wait("p1")
        return {}

    def execute(_state: State) -> State:
        if crash and crash.pop():
            raise RuntimeError("died")
        if cs.get("p1").status is Status.APPROVED:
            cs.execute("p1", {"pay": lambda args, _key: ran.append(args)})
        return {"done": True}

    g = StateGraph(State)
    for node in (propose, approval, execute):
        g.add_node(node.__name__, node)
    g.add_edge(START, "propose")
    g.add_edge("propose", "approval")
    g.add_edge("approval", "execute")
    g.add_edge("execute", END)
    return g.compile(checkpointer=InMemorySaver())


@pytest.mark.parametrize("asynchronous", [False, True], ids=["sync", "async"])
def test_recover_continues_a_run_that_died_after_the_pause(asynchronous):
    cs, ran = Countersign(), []
    graph = explicit(cs, ran, [True])
    graph.invoke({}, CONFIG)
    cs.approve("p1", version=1)
    with pytest.raises(RuntimeError, match="died"):
        cs.resume(graph, "t1")

    assert ran == []
    recovered = asyncio.run(cs.arecover(graph)) if asynchronous else cs.recover(graph)
    assert recovered == ["t1"]
    assert ran == [{"amount": 1}]
    again = asyncio.run(cs.arecover(graph)) if asynchronous else cs.recover(graph)
    assert again == []


@pytest.mark.parametrize("asynchronous", [False, True], ids=["sync", "async"])
def test_recover_resumes_decided_interrupts(asynchronous):
    cs, ran = Countersign(), []
    graph = explicit(cs, ran, [])
    graph.invoke({}, CONFIG)
    cs.approve("p1", version=1)
    recovered = asyncio.run(cs.arecover(graph)) if asynchronous else cs.recover(graph)
    assert recovered == ["t1"] and ran == [{"amount": 1}]


def test_sweep_expires_and_continues():
    now = [datetime(2026, 1, 1, tzinfo=UTC)]
    cs, ran = Countersign(clock=lambda: now[0]), []
    cs.propose("no-thread", [Action("x", {})], title="x", expires="1m")
    graph = explicit(cs, ran, [])
    graph.invoke({}, CONFIG)
    assert cs.sweep(graph) == []
    now[0] += timedelta(hours=2)
    assert cs.sweep(graph) == ["t1"]
    assert cs.get("p1").status is Status.EXPIRED
    assert graph.get_state(CONFIG).values == {"done": True} and ran == []
    assert cs.sweep(graph) == []


def test_foreign_interrupts_are_left_alone():
    from langgraph.types import interrupt

    def ask(_state: State) -> State:
        interrupt("something else")
        return {}

    def orphan(_state: State) -> State:
        interrupt({"countersign_id": "gone"})
        return {}

    for node in (ask, orphan):
        g = StateGraph(State)
        g.add_node("n", node)
        g.add_edge(START, "n")
        g.add_edge("n", END)
        graph = g.compile(checkpointer=InMemorySaver())
        graph.invoke({}, CONFIG)
        Countersign().resume(graph, "t1")
        assert graph.get_state(CONFIG).interrupts


def test_concurrent_aresume_waits_for_the_lock():
    cs, ran = Countersign(), []
    graph = explicit(cs, ran, [])
    graph.invoke({}, CONFIG)
    cs.approve("p1", version=1)

    async def scenario() -> None:
        await asyncio.gather(cs.aresume(graph, "t1"), cs.aresume(graph, "t1"))

    lock = cs._resumer._locks["t1"]
    lock.acquire()

    async def release_later() -> None:
        task = asyncio.create_task(scenario())
        await asyncio.sleep(0.15)
        assert ran == []
        lock.release()
        await task

    asyncio.run(release_later())
    assert ran == [{"amount": 1}]


@pytest.mark.parametrize("how", ["recover", "arecover", "sweep"])
def test_one_failing_thread_does_not_stop_the_others(how, caplog):
    now = [datetime(2026, 1, 1, tzinfo=UTC)]
    cs, ran = Countersign(clock=lambda: now[0]), []

    def node(state: State, config: RunnableConfig) -> State:
        thread_id = config["configurable"]["thread_id"]
        cs.propose(thread_id, [Action("x", {})], title="x", thread_id=thread_id, expires="1m")
        cs.wait(thread_id)
        if thread_id == "bad":
            raise RuntimeError("broken thread")
        ran.append(thread_id)
        return {"done": True}

    g = StateGraph(State)
    g.add_node("n", node)
    g.add_edge(START, "n")
    g.add_edge("n", END)
    graph = g.compile(checkpointer=InMemorySaver())
    for thread_id in ("good", "bad"):
        graph.invoke({}, {"configurable": {"thread_id": thread_id}})
        now[0] += timedelta(seconds=1)

    if how == "sweep":
        now[0] += timedelta(hours=1)
        resumed = cs.sweep(graph)
    else:
        for thread_id in ("good", "bad"):
            cs.approve(thread_id, version=1)
        resumed = cs.recover(graph) if how == "recover" else asyncio.run(cs.arecover(graph))
    assert resumed == ["good"] and ran == ["good"]
    assert "thread bad" in caplog.text

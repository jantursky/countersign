"""The router against the shared contract in protocol/."""

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from langchain_core.messages import AIMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode
from pydantic import BaseModel

from langgraph_countersign import Action, Countersign
from langgraph_countersign._router import change_events

PROTOCOL = Path(__file__).resolve().parents[3] / "protocol"
SCHEMA = json.loads((PROTOCOL / "approval.schema.json").read_text())


def check(definition: str, value: Any) -> None:
    Draft202012Validator({"$ref": f"#/$defs/{definition}", "$defs": SCHEMA["$defs"]}).validate(
        value
    )


@pytest.mark.parametrize(
    "path", sorted((PROTOCOL / "fixtures").glob("*.json")), ids=lambda p: p.stem
)
def test_fixtures_match_the_schema(path):
    check(path.stem.split(".")[0], json.loads(path.read_text()))


def current_user(x_user: str | None = Header(default=None)) -> str:
    if not x_user:
        raise HTTPException(401, "sign in")
    return x_user


class Refund(BaseModel):
    order_id: str
    amount: float


@pytest.fixture
def cs():
    c = Countersign()
    c.register("refund", Refund)
    c.propose(
        "a1",
        [Action("refund", {"order_id": "1042", "amount": 180}, editable=("amount",))],
        title="Refund",
    )
    return c


@pytest.fixture
def client(cs):
    app = FastAPI()
    app.include_router(cs.router(authorize=current_user), prefix="/approvals")
    return TestClient(app, headers={"X-User": "marek"})


def test_authorize_is_required(cs):
    with pytest.raises(TypeError):
        cs.router()
    with pytest.raises(TypeError, match="authorize"):
        cs.router(authorize=None)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", ""),
        ("GET", "/events"),
        ("GET", "/a1"),
        ("POST", "/a1/approve"),
        ("POST", "/a1/reject"),
    ],
)
def test_every_route_is_protected(client, cs, method, path):
    client.headers.pop("X-User")
    response = client.request(method, f"/approvals{path}", json={"version": 1})
    assert response.status_code == 401
    assert cs.get("a1").status == "pending"


def test_list_and_get(client):
    listed = client.get("/approvals", params={"status": ["pending"]})
    check("ApprovalList", listed.json())
    one = client.get("/approvals/a1")
    check("Approval", one.json())
    assert listed.json()["items"] == [one.json()]
    assert client.get("/approvals", params={"status": "done"}).json() == {"items": []}


def test_approve_with_edits(client):
    body = json.loads((PROTOCOL / "fixtures" / "ApproveRequest.edited.json").read_text())
    response = client.post("/approvals/a1/approve", json=body)
    assert response.status_code == 200
    check("Approval", response.json())
    assert response.json()["decided_by"] == "marek"
    assert response.json()["actions"][0]["args"]["amount"] == 120


def test_reject(client):
    body = json.loads((PROTOCOL / "fixtures" / "RejectRequest.reason.json").read_text())
    response = client.post("/approvals/a1/reject", json=body)
    check("Approval", response.json())
    assert response.json()["reason"] == "Ask for a photo first."


def test_errors(client):
    missing = client.get("/approvals/nope")
    assert missing.status_code == 404
    check("Error", missing.json())
    locked = client.post(
        "/approvals/a1/approve", json={"version": 1, "edits": {"0": {"order_id": "9"}}}
    )
    assert (locked.status_code, locked.json()) == (422, {"detail": "not editable: order_id"})
    stale = client.post("/approvals/a1/approve", json={"version": 9})
    assert stale.status_code == 409
    assert client.post("/approvals/a1/approve", json={"version": 1}).status_code == 200
    again = client.post("/approvals/a1/approve", json={"version": 1})
    assert (again.status_code, again.json()) == (409, {"detail": "approval is already approved"})


def test_unknown_body_fields_are_refused(client):
    response = client.post("/approvals/a1/approve", json={"version": 1, "by": "someone-else"})
    assert response.status_code == 422


def test_automatic_approvals_are_not_served(client, cs):
    cs._insert("auto1", [Action("refund", {})], "x", None, None, None, auto=True)
    assert client.get("/approvals/auto1").status_code == 404
    for decision in ("approve", "reject"):
        response = client.post(f"/approvals/auto1/{decision}", json={"version": 1})
        assert response.status_code == 404


def test_authorize_must_return_a_name(cs):
    app = FastAPI()
    app.include_router(cs.router(authorize=lambda: None), prefix="/approvals")
    with pytest.raises(TypeError, match="reviewer's name"):
        TestClient(app).post("/approvals/a1/approve", json={"version": 1})
    assert cs.get("a1").status == "pending"


def test_event_stream():
    cs = Countersign()

    async def scenario() -> list[str]:
        polls = 0

        async def disconnected() -> bool:
            nonlocal polls
            polls += 1
            if polls == 2:
                cs.propose("e1", [Action("x", {})], title="x")
            return polls > 5

        return [chunk async for chunk in change_events(cs, disconnected, 0.01, keepalive=0.02)]

    chunks = asyncio.run(scenario())
    assert chunks[0] == ": connected\n\n"
    assert chunks.count("event: changed\ndata: {}\n\n") == 1
    assert ": ping\n\n" in chunks


def test_events_endpoint_streams(cs, monkeypatch):
    import langgraph_countersign._router as router_module

    async def one(*_: Any, **__: Any):
        yield ": connected\n\n"

    monkeypatch.setattr(router_module, "change_events", one)
    app = FastAPI()
    app.include_router(cs.router(authorize=lambda: "t"), prefix="/approvals")
    response = TestClient(app).get("/approvals/events")
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.text == ": connected\n\n"


def build(cs: Countersign, saver: Any, ran: list[float]) -> Any:
    @cs.guard(editable=["amount"])
    def refund(amount: float) -> str:
        """Refund."""
        ran.append(amount)
        if amount == 13:
            raise ValueError("unlucky")
        return "ok"

    def agent(_state: MessagesState) -> Any:
        return {
            "messages": [
                AIMessage("", tool_calls=[{"name": "refund", "args": {"amount": 180}, "id": "c1"}])
            ]
        }

    g = StateGraph(MessagesState)
    g.add_node("agent", agent)
    g.add_node("tools", ToolNode([refund]))
    g.add_edge(START, "agent")
    g.add_edge("agent", "tools")
    g.add_edge("tools", END)
    return g.compile(checkpointer=saver)


@pytest.mark.parametrize("saver_kind", ["memory", "sqlite"])
@pytest.mark.parametrize("amount", [120, 13], ids=["ok", "tool-fails"])
def test_a_decision_resumes_the_graph(saver_kind, amount, tmp_path):
    import sqlite3

    saver = (
        InMemorySaver()
        if saver_kind == "memory"
        else SqliteSaver(sqlite3.connect(tmp_path / "cp.db", check_same_thread=False))
    )
    cs, ran = Countersign(), []
    graph = build(cs, saver, ran)
    graph.invoke({"messages": []}, {"configurable": {"thread_id": "t1"}})
    (pending,) = cs.list()
    app = FastAPI()
    app.include_router(cs.router(authorize=lambda: "marek", graph=graph), prefix="/approvals")
    response = TestClient(app).post(
        f"/approvals/{pending.id}/approve", json={"version": 1, "edits": {"0": {"amount": amount}}}
    )
    assert response.status_code == 200
    assert ran == [amount]
    assert cs.get(pending.id).status == ("failed" if amount == 13 else "done")

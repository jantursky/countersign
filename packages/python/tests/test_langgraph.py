"""Guarded tools inside real LangGraph graphs."""

import asyncio
from typing import Annotated, Any

import pytest
from langchain.agents import create_agent
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage
from langchain_core.tools import tool
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import InjectedState, ToolNode
from pydantic import Field

from langgraph_countersign import Countersign, CountersignError, Refused, Status

CONFIG = {"configurable": {"thread_id": "t1"}}


def call(name: str, id: str, **args: Any) -> dict[str, Any]:
    return {"name": name, "args": args, "id": id}


def build(cs: Countersign, calls: list[dict[str, Any]], *, fan: bool, asynchronous: bool = False):
    log: list[Any] = []

    @tool
    def send_email(to: str) -> str:
        """Unguarded side effect."""
        log.append(("email", to))
        return "sent"

    if asynchronous:

        @cs.guard(when=lambda a: a["amount"] > 50, title="Refund {amount}", editable=["amount"])
        async def refund(amount: float) -> str:
            """Refund money."""
            log.append(("refund", amount))
            return f"refunded {amount:g}"

    else:

        @cs.guard(when=lambda a: a["amount"] > 50, title="Refund {amount}", editable=["amount"])
        def refund(amount: Annotated[float, Field(gt=0, le=500)]) -> str:
            """Refund money."""
            log.append(("refund", amount))
            return f"refunded {amount:g}"

    def agent(_state: MessagesState) -> Any:
        return {"messages": [AIMessage("", tool_calls=calls)]}

    g = StateGraph(MessagesState)
    g.add_node("agent", agent)
    g.add_node("tools", ToolNode([send_email, refund]))
    g.add_edge(START, "agent")
    if fan:
        g.add_conditional_edges("agent", cs.fan_out("tools"), ["tools", END])
    else:
        g.add_edge("agent", "tools")
    g.add_edge("tools", END)
    return g.compile(checkpointer=InMemorySaver()), log


def tool_messages(graph: Any) -> dict[str, Any]:
    messages = graph.get_state(CONFIG).values["messages"]
    return {m.tool_call_id: m for m in messages if m.type == "tool"}


def approve_all(cs: Countersign, graph: Any) -> None:
    for _ in range(10):
        pending = cs.list(["pending"])
        if not pending:
            return
        for a in pending:
            cs.approve(a.id, version=a.version, by="ann")
        cs.resume(graph, "t1")
    raise AssertionError("approvals never ran out")


def test_edit_180_to_120_then_approve():
    cs = Countersign()
    graph, log = build(cs, [call("refund", "c1", amount=180)], fan=False)
    graph.invoke({"messages": []}, CONFIG)
    (pending,) = cs.list(["pending"])
    assert pending.title == "Refund 180.0"
    assert pending.thread_id == "t1"
    assert log == []

    cs.approve(pending.id, version=1, edits={0: {"amount": 120}}, by="ann")
    cs.resume(graph, "t1")

    assert log == [("refund", 120)]
    done = cs.get(pending.id)
    assert done.status is Status.DONE
    assert done.actions[0].original_args == {"amount": 180}
    assert done.title == "Refund 120.0"
    message = tool_messages(graph)["c1"]
    assert "changed the arguments" in message.content and "refunded 120" in message.content


def test_reject_returns_the_reason_to_the_agent():
    cs = Countersign()
    graph, log = build(cs, [call("refund", "c1", amount=180)], fan=False)
    graph.invoke({"messages": []}, CONFIG)
    (pending,) = cs.list()
    cs.reject(pending.id, version=1, by="ann", reason="ask for a photo")
    cs.resume(graph, "t1")
    assert log == []
    message = tool_messages(graph)["c1"]
    assert message.status == "error" and "ask for a photo" in message.content


@pytest.mark.parametrize("fan", [False, True], ids=["ToolNode", "fan_out"])
def test_each_guarded_call_runs_exactly_once(fan):
    cs = Countersign()
    calls = [call("refund", "c1", amount=180), call("refund", "c2", amount=90)]
    graph, log = build(cs, calls, fan=fan)
    graph.invoke({"messages": []}, CONFIG)
    approve_all(cs, graph)
    assert sorted(log) == [("refund", 90), ("refund", 180)]
    assert not graph.get_state(CONFIG).interrupts


def test_call_below_the_threshold_is_not_repeated_by_a_node_rerun():
    cs = Countersign()
    calls = [call("refund", "small", amount=10), call("refund", "big", amount=180)]
    graph, log = build(cs, calls, fan=False)
    graph.invoke({"messages": []}, CONFIG)
    assert [a.actions[0].args for a in cs.list()] == [{"amount": 180}]
    approve_all(cs, graph)
    assert sorted(log) == [("refund", 10), ("refund", 180)]


def test_fan_out_runs_an_unguarded_sibling_once():
    cs = Countersign()
    calls = [
        call("send_email", "e", to="a"),
        call("refund", "c1", amount=180),
        call("refund", "c2", amount=90),
    ]
    graph, log = build(cs, calls, fan=True)
    graph.invoke({"messages": []}, CONFIG)
    assert len(cs.list(["pending"])) == 2
    approve_all(cs, graph)
    assert sorted(log, key=str) == sorted(
        [("email", "a"), ("refund", 90), ("refund", 180)], key=str
    )


def test_fan_out_ends_without_tool_calls():
    assert Countersign().fan_out("tools")({"messages": [AIMessage("hi")]}) == END


def test_resume_before_a_decision_changes_nothing():
    cs = Countersign()
    graph, log = build(cs, [call("refund", "c1", amount=180)], fan=False)
    graph.invoke({"messages": []}, CONFIG)
    cs.resume(graph, "t1")
    assert log == [] and len(cs.list(["pending"])) == 1


def test_a_forged_resume_value_does_not_approve():
    from langgraph.types import Command

    cs = Countersign()
    graph, log = build(cs, [call("refund", "c1", amount=180)], fan=False)
    graph.invoke({"messages": []}, CONFIG)
    graph.invoke(Command(resume={"type": "approve"}), CONFIG)
    assert log == [] and graph.get_state(CONFIG).interrupts


def test_edit_is_validated_against_the_tool_signature():
    from langgraph_countersign import InvalidEdit

    cs = Countersign()
    graph, _ = build(cs, [call("refund", "c1", amount=180)], fan=False)
    graph.invoke({"messages": []}, CONFIG)
    (pending,) = cs.list()
    for bad in (100_000, -1, "lots"):
        with pytest.raises(InvalidEdit):
            cs.approve(pending.id, version=1, edits={0: {"amount": bad}})
    assert cs.get(pending.id).status is Status.PENDING


def test_invalid_model_arguments_create_no_approval():
    cs = Countersign()
    graph, log = build(cs, [call("refund", "c1", amount="a lot")], fan=False)
    graph.invoke({"messages": []}, CONFIG)
    assert log == [] and cs.list() == []
    assert tool_messages(graph)["c1"].status == "error"


def test_failing_rule_fails_closed():
    cs = Countersign()
    ran = []

    @cs.guard(when=lambda a: a["missing"] > 1)
    def danger(x: int) -> str:
        """Danger."""
        ran.append(x)
        return "ok"

    with pytest.raises(KeyError):
        danger.invoke({"name": "danger", "args": {"x": 1}, "id": "c", "type": "tool_call"}, CONFIG)
    assert ran == []


def test_needs_a_thread_and_a_call_id():
    cs = Countersign()

    @cs.guard()
    def danger(x: int) -> str:
        """Danger."""
        return "ok"

    with pytest.raises(CountersignError, match="thread_id"):
        danger.invoke({"name": "danger", "args": {"x": 1}, "id": "c", "type": "tool_call"})
    with pytest.raises(CountersignError, match="tool call with an id"):
        danger.invoke({"x": 1}, CONFIG)


def test_editable_must_name_real_arguments():
    with pytest.raises(ValueError, match="amuont"):

        @Countersign().guard(editable=["amuont"])
        def refund(amount: float) -> str:
            """Refund."""
            return "ok"


def test_refused_ends_as_failed_and_tells_the_agent():
    cs = Countersign()

    @cs.guard(when=lambda _: False)
    def refund(amount: float) -> str:
        """Refund."""
        raise Refused("card expired")

    message = refund.invoke(
        {"name": "refund", "args": {"amount": 5}, "id": "c", "type": "tool_call"}, CONFIG
    )
    assert message.status == "error" and "card expired" in message.content


def test_command_results_are_rejected():
    from langgraph.types import Command

    cs = Countersign()

    @cs.guard(when=lambda _: False)
    def jump(x: int) -> Any:
        """Jump."""
        return Command(update={})

    message = jump.invoke(
        {"name": "jump", "args": {"x": 1}, "id": "c", "type": "tool_call"}, CONFIG
    )
    assert message.status == "error" and "not a Command" in message.content


def test_injected_state_is_passed_through_and_not_shown():
    cs = Countersign()
    seen = []

    @cs.guard()
    def note(text: str, state: Annotated[dict, InjectedState]) -> dict[str, int]:
        """Note."""
        seen.append(len(state["messages"]))
        return {"length": len(text)}

    def agent(_state: MessagesState) -> Any:
        return {"messages": [AIMessage("", tool_calls=[call("note", "n1", text="abc")])]}

    g = StateGraph(MessagesState)
    g.add_node("agent", agent)
    g.add_node("tools", ToolNode([note]))
    g.add_edge(START, "agent")
    g.add_conditional_edges("agent", cs.fan_out("tools"), ["tools", END])
    graph = g.compile(checkpointer=InMemorySaver())
    graph.invoke({"messages": []}, CONFIG)
    (pending,) = cs.list()
    assert pending.actions[0].args == {"text": "abc"}
    approve_all(cs, graph)
    assert seen == [1]
    assert tool_messages(graph)["n1"].content == '{"length": 3}'


def test_async_graph():
    cs = Countersign()
    graph, log = build(cs, [call("refund", "c1", amount=180)], fan=True, asynchronous=True)

    async def scenario() -> None:
        await graph.ainvoke({"messages": []}, CONFIG)
        (pending,) = cs.list()
        assert log == []
        cs.approve(pending.id, version=1, edits={"0": {"amount": 120}}, by="ann")
        await cs.aresume(graph, "t1")

    asyncio.run(scenario())
    assert log == [("refund", 120)]


def test_async_reject():
    cs = Countersign()
    graph, log = build(cs, [call("refund", "c1", amount=180)], fan=True, asynchronous=True)

    async def scenario() -> None:
        await graph.ainvoke({"messages": []}, CONFIG)
        (pending,) = cs.list()
        cs.reject(pending.id, version=1, reason="no")
        await cs.aresume(graph, "t1")

    asyncio.run(scenario())
    assert log == []


def test_async_invalid_arguments():
    cs = Countersign()
    graph, log = build(cs, [call("refund", "c1", amount="x")], fan=True, asynchronous=True)
    asyncio.run(graph.ainvoke({"messages": []}, CONFIG))
    assert log == [] and cs.list() == []


class FakeModel(GenericFakeChatModel):
    def bind_tools(self, tools: Any, **kwargs: Any) -> "FakeModel":
        return self


def make_agent(cs: Countersign, log: list[Any], *, fails: bool = False):
    @tool
    def refund(amount: float) -> str:
        """Refund money."""
        if fails:
            raise ValueError("boom")
        log.append(("refund", amount))
        return "refunded"

    @tool
    def lookup(order: str) -> str:
        """Look up an order."""
        log.append(("lookup", order))
        return "found"

    model = FakeModel(
        messages=iter(
            [
                AIMessage(
                    "",
                    tool_calls=[
                        call("lookup", "l1", order="1042"),
                        call("refund", "r1", amount=180),
                    ],
                ),
                AIMessage("All done."),
            ]
        )
    )
    middleware = cs.middleware(
        tools=[refund, lookup],
        policies={"refund": {"editable": ["amount"], "title": lambda a: f"Refund {a['amount']:g}"}},
    )
    return create_agent(
        model, [refund, lookup], middleware=[middleware], checkpointer=InMemorySaver()
    )


@pytest.mark.parametrize("decision", ["edit", "reject"])
def test_create_agent_middleware(decision):
    cs, log = Countersign(), []
    agent = make_agent(cs, log)
    agent.invoke({"messages": [("user", "refund me")]}, CONFIG)
    (pending,) = cs.list(["pending"])
    assert pending.title == "Refund 180"
    assert log == [("lookup", "1042")]
    if decision == "edit":
        cs.approve(pending.id, version=1, edits={"0": {"amount": 120}})
    else:
        cs.reject(pending.id, version=1, reason="no")
    cs.resume(agent, "t1")
    expected = [("lookup", "1042")] + ([("refund", 120)] if decision == "edit" else [])
    assert log == expected
    assert agent.get_state(CONFIG).values["messages"][-1].content == "All done."


@pytest.mark.parametrize("decision", ["edit", "reject"])
def test_create_agent_middleware_async(decision):
    cs, log = Countersign(), []
    agent = make_agent(cs, log)

    async def scenario() -> None:
        await agent.ainvoke({"messages": [("user", "refund me")]}, CONFIG)
        (pending,) = cs.list(["pending"])
        if decision == "edit":
            cs.approve(pending.id, version=1, edits={"0": {"amount": 120}})
        else:
            cs.reject(pending.id, version=1, reason="no")
        await cs.aresume(agent, "t1")

    asyncio.run(scenario())
    assert (("refund", 120) in log) is (decision == "edit")


def test_failing_tool_is_not_recorded_as_done():
    cs, log = Countersign(), []
    agent = make_agent(cs, log, fails=True)
    agent.invoke({"messages": [("user", "refund me")]}, CONFIG)
    (pending,) = cs.list(["pending"])
    cs.approve(pending.id, version=1)
    cs.resume(agent, "t1")
    failed = cs.get(pending.id)
    assert failed.status is Status.FAILED and "boom" in (failed.error or "")


def test_middleware_rejects_policies_for_unknown_tools():
    @tool
    def refund(amount: float) -> str:
        """Refund."""
        return "ok"

    with pytest.raises(ValueError, match="refnud"):
        Countersign().middleware(tools=[refund], policies={"refnud": {}})
    with pytest.raises(ValueError, match="amuont"):
        Countersign().middleware(tools=[refund], policies={"refund": {"editable": ["amuont"]}})
    with pytest.raises(ValueError, match="edtiable"):
        Countersign().middleware(tools=[refund], policies={"refund": {"edtiable": []}})  # type: ignore[typeddict-unknown-key]


def test_middleware_needs_a_pydantic_schema():
    from langchain_core.tools import StructuredTool

    raw = StructuredTool(
        name="raw",
        description="raw",
        func=lambda **_: "ok",
        args_schema={"type": "object", "properties": {"x": {"type": "integer"}}},
    )
    with pytest.raises(ValueError, match="Pydantic"):
        Countersign().middleware(tools=[raw], policies={"raw": {}})


def test_command_result_is_not_repeated():
    from langgraph.types import Command

    cs, ran = Countersign(), []

    @cs.guard(when=lambda _: False)
    def jump(x: int) -> Any:
        """Jump."""
        ran.append(x)
        return Command(update={})

    request = {"name": "jump", "args": {"x": 1}, "id": "c", "type": "tool_call"}
    jump.invoke(request, CONFIG)
    jump.invoke(request, CONFIG)
    assert ran == [1]


@pytest.mark.parametrize("asynchronous", [False, True], ids=["sync", "async"])
def test_middleware_does_not_ask_about_invalid_arguments(asynchronous):
    cs = Countersign()

    @tool
    def refund(amount: float) -> str:
        """Refund money."""
        raise AssertionError("must not run")

    model = FakeModel(
        messages=iter(
            [AIMessage("", tool_calls=[call("refund", "r1", amount="a lot")]), AIMessage("ok")]
        )
    )
    middleware = cs.middleware(tools=[refund], policies={"refund": {}})
    agent = create_agent(model, [refund], middleware=[middleware], checkpointer=InMemorySaver())
    payload = {"messages": [("user", "hi")]}
    if asynchronous:
        asyncio.run(agent.ainvoke(payload, CONFIG))
    else:
        agent.invoke(payload, CONFIG)
    assert cs.list() == []
    messages = agent.get_state(CONFIG).values["messages"]
    assert any(m.type == "tool" and "Invalid arguments" in m.content for m in messages)


def test_middleware_shows_default_arguments():
    cs = Countersign()

    @tool
    def refund(amount: float = 10, note: str = "") -> str:
        """Refund money."""
        return "ok"

    model = FakeModel(messages=iter([AIMessage("", tool_calls=[call("refund", "r1")])]))
    middleware = cs.middleware(tools=[refund], policies={"refund": {"editable": ["amount"]}})
    agent = create_agent(model, [refund], middleware=[middleware], checkpointer=InMemorySaver())
    agent.invoke({"messages": [("user", "hi")]}, CONFIG)
    (pending,) = cs.list()
    assert pending.actions[0].args == {"amount": 10, "note": ""}
    assert pending.actions[0].editable == ("amount",)


@pytest.mark.parametrize("kind", ["unit", "secret", "broken"])
def test_arguments_that_change_on_revalidation_are_refused(kind):
    from pydantic import BeforeValidator, SecretStr

    def only_text(value: Any) -> int:
        if not isinstance(value, str):
            raise ValueError("text only")
        return len(value)

    types: dict[str, Any] = {
        "unit": Annotated[int, BeforeValidator(lambda v: round(float(v) * 100))],
        "secret": SecretStr,
        "broken": Annotated[int, BeforeValidator(only_text)],
    }
    values = {"unit": 1.8, "secret": "hunter2", "broken": "abc"}
    cs, ran = Countersign(), []

    def pay(value: Any) -> str:
        """Pay."""
        ran.append(value)
        return "ok"

    pay.__annotations__["value"] = types[kind]
    guarded = cs.guard()(pay)
    request = {"name": "pay", "args": {"value": values[kind]}, "id": "c", "type": "tool_call"}
    with pytest.raises(CountersignError, match="validated twice"):
        guarded.invoke(request, CONFIG)
    assert ran == [] and cs.list() == []


def test_edit_that_would_be_transformed_is_refused():
    from pydantic import AfterValidator, BaseModel

    from langgraph_countersign import Action, InvalidEdit

    class Args(BaseModel):
        amount: Annotated[int, AfterValidator(lambda v: v * 100)]

    cs = Countersign()
    cs.register("pay", Args)
    cs.propose("p", [Action("pay", {"amount": 2}, editable=("amount",))], title="Pay")
    with pytest.raises(InvalidEdit, match="would not run as shown"):
        cs.approve("p", version=1, edits={0: {"amount": 3}})


def test_a_tool_that_raised_is_not_run_again():
    cs, sent = Countersign(), []

    @cs.guard()
    def pay(to: str) -> str:
        """Pay."""
        sent.append(to)
        if to == "alice":
            raise TimeoutError("gateway")
        return "ok"

    def agent(_state: MessagesState) -> Any:
        calls = [call("pay", "a", to="alice"), call("pay", "b", to="bob")]
        return {"messages": [AIMessage("", tool_calls=calls)]}

    g = StateGraph(MessagesState)
    g.add_node("agent", agent)
    g.add_node("tools", ToolNode([pay]))
    g.add_edge(START, "agent")
    g.add_edge("agent", "tools")
    g.add_edge("tools", END)
    graph = g.compile(checkpointer=InMemorySaver())
    graph.invoke({"messages": []}, CONFIG)
    approve_all(cs, graph)
    cs.recover(graph)
    assert sent == ["alice", "bob"]
    assert "may or may not have taken effect" in tool_messages(graph)["a"].content


def test_an_interrupt_inside_a_guarded_tool_still_pauses():
    from langgraph.types import Command, interrupt

    cs, ran = Countersign(), []

    @cs.guard(when=lambda _: False)
    def ask(x: int) -> str:
        """Ask."""
        ran.append(interrupt("sure?"))
        return "ok"

    def agent(_state: MessagesState) -> Any:
        return {"messages": [AIMessage("", tool_calls=[call("ask", "q", x=1)])]}

    g = StateGraph(MessagesState)
    g.add_node("agent", agent)
    g.add_node("tools", ToolNode([ask]))
    g.add_edge(START, "agent")
    g.add_edge("agent", "tools")
    g.add_edge("tools", END)
    graph = g.compile(checkpointer=InMemorySaver())
    graph.invoke({"messages": []}, CONFIG)
    assert graph.get_state(CONFIG).interrupts
    graph.invoke(Command(resume="yes"), CONFIG)
    assert ran == ["yes"] and tool_messages(graph)["q"].content == "ok"

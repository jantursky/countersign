"""Approval policies for agents built with ``langchain.agents.create_agent``."""

import asyncio
from collections.abc import Awaitable, Callable, Mapping, Sequence
from typing import Any

from langchain.agents.middleware import AgentMiddleware
from langchain.tools.tool_node import ToolCallRequest
from langchain_core.messages import ToolMessage
from langchain_core.tools import BaseTool
from langgraph.types import Command
from pydantic import BaseModel, ValidationError

from ._core.engine import Engine
from ._core.errors import Refused
from ._gate import Gate, Policy, content_of, denied, outcome, raised, validated


class CountersignMiddleware(AgentMiddleware):
    def __init__(
        self, engine: Engine, tools: Sequence[BaseTool], policies: Mapping[str, Policy]
    ) -> None:
        super().__init__()
        by_name = {tool.name: tool for tool in tools}
        unknown = policies.keys() - by_name.keys()
        if unknown:
            # A misspelled name would otherwise leave the real tool unguarded.
            raise ValueError(f"policies for unknown tools: {', '.join(sorted(unknown))}")
        self._engine = engine
        self._gates: dict[str, Gate] = {}
        self._schemas: dict[str, type[BaseModel]] = {}
        for name, policy in policies.items():
            schema = by_name[name].tool_call_schema
            if not (isinstance(schema, type) and issubclass(schema, BaseModel)):
                raise ValueError(f"tool {name!r} needs a Pydantic argument schema")
            missing = set(policy.get("editable", ())) - schema.model_fields.keys()
            if missing:
                raise ValueError(f"editable fields not in {name}(): {', '.join(sorted(missing))}")
            gate = Gate(name, policy)
            engine.register(name, schema, title=gate.title)
            self._schemas[name] = schema
            self._gates[name] = gate

    def _arguments(self, call: Any) -> dict[str, Any] | ToolMessage:
        """The call's arguments with defaults filled in, or the error to give the model."""
        try:
            return validated(self._schemas[call["name"]], call["args"], call["name"])
        except ValidationError as e:
            return ToolMessage(
                f"Not executed. Invalid arguments: {e}",
                tool_call_id=str(call["id"]),
                name=call["name"],
                status="error",
            )

    def wrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], ToolMessage | Command[Any]],
    ) -> ToolMessage | Command[Any]:
        call = request.tool_call
        gate = self._gates.get(call["name"])
        if gate is None:
            return handler(request)
        args = self._arguments(call)
        if isinstance(args, ToolMessage):
            return args
        approval = gate.open(self._engine, args, call["id"], request.runtime.config)
        call_id = str(call["id"])
        if message := denied(approval, call_id, gate.name):
            return message

        def run(approved: dict[str, Any], _key: str) -> Any:
            try:
                result = handler(request.override(tool_call={**call, "args": approved}))
            except Exception as e:
                raise raised(e) from e
            return _successful(result, gate.name)

        done = self._engine.execute(approval.id, {gate.name: run})
        return outcome(done, call_id, gate.name)

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]],
    ) -> ToolMessage | Command[Any]:
        call = request.tool_call
        gate = self._gates.get(call["name"])
        if gate is None:
            return await handler(request)
        args = self._arguments(call)
        if isinstance(args, ToolMessage):
            return args
        approval = await asyncio.to_thread(
            gate.open, self._engine, args, call["id"], request.runtime.config
        )
        call_id = str(call["id"])
        if message := denied(approval, call_id, gate.name):
            return message

        async def run(approved: dict[str, Any], _key: str) -> Any:
            try:
                result = await handler(request.override(tool_call={**call, "args": approved}))
            except Exception as e:
                raise raised(e) from e
            return _successful(result, gate.name)

        done = await self._engine.aexecute(approval.id, {gate.name: run})
        return outcome(done, call_id, gate.name)


def _successful(result: Any, name: str) -> Any:
    if isinstance(result, ToolMessage) and result.status == "error":
        raise Refused(f"{result.content}. It will not be retried automatically")
    return content_of(result, name)

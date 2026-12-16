"""``@guard``: a LangChain tool that asks before it runs."""

import asyncio
import inspect
from collections.abc import Callable
from typing import Any

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, PrivateAttr, ValidationError

from ._core.engine import Engine
from ._gate import Gate, Policy, content_of, denied, outcome, raised, validated


class GuardedTool(StructuredTool):
    _engine: Engine = PrivateAttr()
    _gate: Gate = PrivateAttr()

    def _visible(self, tool_input: Any) -> dict[str, Any] | None:
        """The validated arguments the model chose, without injected ones.

        None if they do not validate; the call then goes to LangChain untouched, which
        produces its usual error and never reaches the function.
        """
        schema = self.tool_call_schema
        assert isinstance(schema, type) and issubclass(schema, BaseModel)
        if not isinstance(tool_input, dict):
            return None
        given = {k: v for k, v in tool_input.items() if k in schema.model_fields}
        try:
            return validated(schema, given, self.name)
        except ValidationError:
            return None

    def run(self, tool_input: Any, *args: Any, **kwargs: Any) -> Any:
        visible = self._visible(tool_input)
        if visible is None:
            self._parse_input(tool_input, kwargs.get("tool_call_id"))
            raise ValueError(f"invalid arguments for {self.name}")
        call_id = kwargs.get("tool_call_id")
        approval = self._gate.open(self._engine, visible, call_id, kwargs.get("config"))
        assert call_id is not None
        if message := denied(approval, call_id, self.name):
            return message

        def handler(approved: dict[str, Any], _key: str) -> Any:
            try:
                result = StructuredTool.run(self, {**tool_input, **approved}, *args, **kwargs)
            except Exception as e:
                raise raised(e) from e
            return content_of(result, self.name)

        done = self._engine.execute(approval.id, {self.name: handler})
        return outcome(done, call_id, self.name)

    async def arun(self, tool_input: Any, *args: Any, **kwargs: Any) -> Any:
        visible = self._visible(tool_input)
        if visible is None:
            self._parse_input(tool_input, kwargs.get("tool_call_id"))
            raise ValueError(f"invalid arguments for {self.name}")
        call_id = kwargs.get("tool_call_id")
        # interrupt() reads the run's context variables, which to_thread carries over.
        approval = await asyncio.to_thread(
            self._gate.open, self._engine, visible, call_id, kwargs.get("config")
        )
        assert call_id is not None
        if message := denied(approval, call_id, self.name):
            return message

        async def handler(approved: dict[str, Any], _key: str) -> Any:
            try:
                result = await StructuredTool.arun(
                    self, {**tool_input, **approved}, *args, **kwargs
                )
            except Exception as e:
                raise raised(e) from e
            return content_of(result, self.name)

        done = await self._engine.aexecute(approval.id, {self.name: handler})
        return outcome(done, call_id, self.name)


def guard_function(engine: Engine, policy: Policy) -> Callable[[Callable[..., Any]], GuardedTool]:
    def decorate(function: Callable[..., Any]) -> GuardedTool:
        if inspect.iscoroutinefunction(function):
            tool = GuardedTool.from_function(coroutine=function, parse_docstring=False)
        else:
            tool = GuardedTool.from_function(function)
        assert isinstance(tool, GuardedTool)
        schema = tool.tool_call_schema
        assert isinstance(schema, type) and issubclass(schema, BaseModel)
        fields = schema.model_fields.keys()
        unknown = set(policy.get("editable", ())) - fields
        if unknown:
            raise ValueError(f"editable fields not in {tool.name}(): {', '.join(sorted(unknown))}")
        assert isinstance(tool.args_schema, type) and issubclass(tool.args_schema, BaseModel)
        tool._engine = engine
        tool._gate = Gate(tool.name, policy)
        engine.register(tool.name, schema, title=tool._gate.title)
        return tool

    return decorate


__all__ = ["BaseTool", "GuardedTool", "guard_function"]

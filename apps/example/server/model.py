"""A chat model that plays the support agent from scenario.json, so no API key is needed."""

import json
import time
from pathlib import Path
from typing import Any

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult

SCENARIO = json.loads((Path(__file__).parent.parent / "scenario.json").read_text("utf-8"))

_CHANGED = "A human reviewer changed the arguments before approving: "
_REASON = " Reason: "


def _call(text: str, name: str, **args: Any) -> AIMessage:
    return AIMessage(text, tool_calls=[{"name": name, "args": args, "id": f"call_{name}"}])


def _reply(result: ToolMessage) -> str:
    replies: dict[str, str] = SCENARIO["replies"]
    content = str(result.content)
    proposed = SCENARIO["order"]["amount"]
    if result.status == "error":
        _, found, reason = content.partition(_REASON)
        template = replies["rejectedWithReason" if found else "rejected"]
        return template.replace("{reason}", reason)
    if content.startswith(_CHANGED):
        changed = json.loads(content.removeprefix(_CHANGED).splitlines()[0])
        return (
            replies["edited"]
            .replace("{proposed}", f"{proposed:g}")
            .replace("{amount}", f"{changed['amount']:g}")
        )
    return replies["approved"].replace("{amount}", f"{proposed:g}")


def next_message(messages: list[BaseMessage]) -> AIMessage:
    results = {m.name: m for m in messages if isinstance(m, ToolMessage)}
    order = SCENARIO["order"]
    if "refund" in results:
        return AIMessage(_reply(results["refund"]))
    if "lookup_order" in results:
        return _call(
            SCENARIO["agent"]["propose"], "refund", order_id=order["id"], amount=order["amount"]
        )
    return _call(SCENARIO["agent"]["lookup"], "lookup_order", order_id=order["id"])


class ScriptedModel(BaseChatModel):
    delay: float = 0.6

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def _generate(self, messages: list[BaseMessage], *args: Any, **kwargs: Any) -> ChatResult:
        time.sleep(self.delay)
        return ChatResult(generations=[ChatGeneration(message=next_message(messages))])

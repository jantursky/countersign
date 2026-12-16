<p align="center">
  <img src=".github/assets/banner.svg" alt="Countersign: human approvals for langgraph agents" width="420">
</p>

# countersign

Human-in-the-loop approvals for LangGraph agents. The agent stops before a risky action, a person sees what it wants to do, changes it if needed, approves or rejects it, and the agent carries on.

[![CI](https://github.com/jantursky/countersign/actions/workflows/ci.yml/badge.svg)](https://github.com/jantursky/countersign/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/jantursky/countersign/graph/badge.svg)](https://codecov.io/gh/jantursky/countersign)
[![PyPI](https://img.shields.io/pypi/v/langgraph-countersign)](https://pypi.org/project/langgraph-countersign/)
[![npm](https://img.shields.io/npm/v/vue-countersign)](https://www.npmjs.com/package/vue-countersign)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Docs](https://countersign-langgraph-docs.vercel.app) · [Demo](https://countersign-langgraph-demo.vercel.app) · [PyPI](https://pypi.org/project/langgraph-countersign/) · [npm](https://www.npmjs.com/package/vue-countersign) · [Changelog](CHANGELOG.md)

<p align="center">
  <img src=".github/assets/walkthrough.gif" alt="An agent pauses before a 180 € refund, a reviewer changes it to 120 € and approves, and the agent finishes the reply" width="880">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/resumed-dark.png">
    <img src=".github/assets/resumed-light.png" alt="The finished run: the refund went out for 120 € and the approval shows who changed the amount" width="880">
  </picture>
</p>

| Package                                    | What it is                                                   | Install                                        |
| ------------------------------------------ | ------------------------------------------------------------ | ---------------------------------------------- |
| [`langgraph-countersign`](packages/python) | Guard for tools, approval store, audit trail, FastAPI router | `pip install "langgraph-countersign[fastapi]"` |
| [`vue-countersign`](packages/vue)          | Vue 3 components for the person who decides                  | `npm install vue-countersign`                  |

## Example

Mark the tool that needs a second signature. This runs as is, without an API key:

<!-- sample: packages/python/tests/samples/quickstart.py -->

```python
from langchain_core.messages import AIMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode

from langgraph_countersign import Countersign

cs = Countersign("memory://")  # or "sqlite:///approvals.db", "postgresql://..."


@cs.guard(
    when=lambda args: args["amount"] > 50,
    title="Refund {amount:g} € for order {order_id}",
    editable=["amount"],
    expires="24h",
)
def refund(order_id: str, amount: float) -> str:
    """Refund a customer."""
    return f"Refunded {amount:g} € for order {order_id}"


def agent(state: MessagesState):
    # Your model goes here. This one always wants to refund 180 €.
    call = {"name": "refund", "args": {"order_id": "1042", "amount": 180}, "id": "call_1"}
    return {"messages": [AIMessage("", tool_calls=[call])]}


builder = StateGraph(MessagesState)
builder.add_node("agent", agent)
builder.add_node("tools", ToolNode([refund]))
builder.add_edge(START, "agent")
builder.add_conditional_edges("agent", cs.fan_out("tools"), ["tools", END])
builder.add_edge("tools", END)
graph = builder.compile(checkpointer=InMemorySaver())

config = {"configurable": {"thread_id": "ticket-1042"}}
graph.invoke({"messages": []}, config)  # pauses before the refund

(approval,) = cs.list(["pending"])
print(approval.title)  # Refund 180 € for order 1042

# This is what the Approve button does.
cs.approve(approval.id, version=approval.version, edits={0: {"amount": 120}}, by="marek")
cs.resume(graph, "ticket-1042")

print(graph.get_state(config).values["messages"][-1].content)
# A human reviewer changed the arguments before approving: {"amount": 120.0}
# Refunded 120 € for order 1042
```

Mount the router, with your own authentication:

```python
app.include_router(cs.router(authorize=current_user, graph=graph), prefix="/approvals")
```

Put the queue into your admin:

<!-- sample: packages/vue/test/samples/Usage.vue -->

```vue
<script setup lang="ts">
import { ApprovalQueue, type Approval } from 'vue-countersign'
import 'vue-countersign/style.css'

function onDecided(approval: Approval) {
  console.log(approval.id, approval.status)
}
</script>

<template>
  <ApprovalQueue endpoint="/approvals" @decided="onDecided" />
</template>
```

## Why

LangGraph has `interrupt()`, and LangChain has a human-in-the-loop middleware. Both can pause a run. What is left for you to build:

- **Running once.** LangGraph re-runs a node from the top on resume. A naive guard inside a `ToolNode` with two refunds in one message pays the first one twice. countersign records every guarded call and replays the result.
- **A decision that survives.** Approvals live in SQLite or Postgres, with who decided, when, and what they changed. A resume value alone approves nothing.
- **Edits with limits.** The reviewer changes only the fields you list, and the server validates them against the tool's signature.
- **Two people, one request.** Decisions are bound to the version the reviewer saw. The second one gets a 409.
- **Nobody answered.** Requests can expire, and an expired request does not run.
- **The screen.** A queue, a form and an audit trail that drop into an existing Vue app.

## How it works

1. The model calls a guarded tool. `@cs.guard` writes a pending approval and raises a LangGraph interrupt ([`_gate.py`](packages/python/src/langgraph_countersign/_gate.py)).
2. The checkpointer saves the paused run. The process can stop here.
3. `vue-countersign` lists the approval through the router ([`_router.py`](packages/python/src/langgraph_countersign/_router.py), contract in [`protocol/`](protocol)).
4. The reviewer approves or rejects. The store takes the decision only if the version still matches ([`engine.py`](packages/python/src/langgraph_countersign/_core/engine.py)).
5. The router resumes the thread ([`_resume.py`](packages/python/src/langgraph_countersign/_resume.py)). The guard reads the decision from the store and runs the tool once, with the approved arguments, or tells the agent why it did not.

## Good to know

- Execution is at-least-once across crashes. If a process dies after the side effect and before the result is recorded, the action can run again. Use idempotency keys for payments.
- A guarded tool that raises is recorded as failed and is not retried automatically.
- Unguarded tools that share a `ToolNode` call list with a guarded one re-run on resume. Route with `cs.fan_out("tools")`, as in the example. `create_agent` does this already.
- Everyone your `authorize` dependency lets in can see and decide every approval. There are no roles in 1.0.

See [SECURITY.md](SECURITY.md) for the rest.

## Prior art

- [LangChain `HumanInTheLoopMiddleware`](https://docs.langchain.com/oss/python/langchain/human-in-the-loop): conditional interrupts with approve, edit and reject. No decision store, audit log, expiry, per-field edit limits or UI.
- [Agent Inbox](https://github.com/langchain-ai/agent-inbox) and [Agent Chat UI](https://github.com/langchain-ai/agent-chat-ui): React applications you run next to your product. Both repositories are archived.
- [LangGraph Approval Hub](https://github.com/suryamr2002/langgraph-approval-hub): a Next.js dashboard on Supabase with a Python SDK.

countersign is for the case where the approvals belong inside the admin you already have, on your own database.

## Support

Python 3.11 to 3.14, LangGraph 1.x. Vue 3.5 or newer, in current Chromium, Firefox and Safari.

## Development

```sh
bun install
(cd packages/python && uv sync)
bun run check
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © [Jan Tursky](https://jantursky.com)

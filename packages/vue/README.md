<p align="center">
  <img src="https://raw.githubusercontent.com/jantursky/countersign/main/.github/assets/banner.svg" alt="Countersign: human approvals for langgraph agents" width="420">
</p>

# vue-countersign

Vue 3 components for approving what a LangGraph agent wants to do: an approval queue, a card with editable arguments, a diff and an audit trail. The backend is [langgraph-countersign](https://pypi.org/project/langgraph-countersign/).

[Docs](https://countersign-langgraph-docs.vercel.app) · [Demo](https://countersign-langgraph-demo.vercel.app) · [GitHub](https://github.com/jantursky/countersign)

<p align="center">
  <img src="https://raw.githubusercontent.com/jantursky/countersign/main/.github/assets/review-light.png" alt="Approval queue with a refund where the reviewer changed 180 to 120, next to the agent conversation" width="880">
</p>

```sh
npm install vue-countersign
```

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

## What is exported

| Export                    | Use                                                                              |
| ------------------------- | -------------------------------------------------------------------------------- |
| `ApprovalQueue`           | Pending approvals from an `endpoint` or a `client`, live over server-sent events |
| `ApprovalCard`            | One approval: arguments, inputs for editable fields, approve and reject          |
| `ArgumentDiff`            | What the reviewer changed, old and new value                                     |
| `AuditTrail`              | Who did what, and when                                                           |
| `useApprovals()`          | The same data and decisions, without the UI                                      |
| `createApprovalsClient()` | Typed client for the HTTP API, with custom `fetch` and headers                   |

Strings are replaced through the `labels` prop. Colors are `--cs-*` CSS variables, with a dark set under `.dark` or `[data-theme="dark"]`. Agent-provided content is always rendered as text.

Guides and API reference are in the [repository](https://github.com/jantursky/countersign).

## License

MIT

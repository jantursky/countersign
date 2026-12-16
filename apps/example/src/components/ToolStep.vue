<script setup lang="ts">
import { computed } from 'vue'

import type { Conversation, Message, ToolCall } from '../backend/types'

const props = defineProps<{
  call: ToolCall
  result: Extract<Message, { kind: 'tool' }> | undefined
  status: Conversation['status']
}>()

const code = computed(() => {
  const args = Object.entries(props.call.args).map(([key, value]) => `${key}=${JSON.stringify(value)}`)
  return `${props.call.name}(${args.join(', ')})`
})
</script>

<template>
  <div class="step" :data-tool="call.name">
    <p class="step__label">Tool call</p>
    <code class="step__call">{{ code }}</code>
    <template v-if="result">
      <p class="step__label" :class="{ 'step__label--failed': result.failed }">
        {{ result.failed ? 'Not executed' : 'Result' }}
      </p>
      <p class="step__result">{{ result.text }}</p>
    </template>
    <p v-else-if="status === 'waiting'" class="step__waiting">
      Paused until a person decides. <a href="#approvals">Review the request</a>
    </p>
    <p v-else class="step__label">Running…</p>
  </div>
</template>

<style scoped>
.step {
  display: grid;
  gap: 4px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--cs-border);
  border-radius: 10px;
  background: var(--cs-surface);
}

.step p {
  margin: 0;
}

.step__label {
  color: var(--cs-text-muted);
  font-size: 12px;
  font-weight: 500;
}

.step__label:not(:first-child) {
  margin-top: 8px !important;
}

.step__label--failed {
  color: var(--cs-reject);
}

.step__call {
  padding: 8px;
  border-radius: 6px;
  background: var(--cs-surface-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.step__result {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

.step__waiting {
  margin-top: 8px !important;
  color: var(--cs-warn);
  font-size: 13px;
}

.step__waiting a {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
}

@media (pointer: coarse) {
  .step__waiting a {
    min-height: 44px;
  }
}
</style>

<script setup lang="ts">
import { computed } from 'vue'

import scenario from '../../scenario.json'
import type { Conversation, Message } from '../backend/types'
import ToolStep from './ToolStep.vue'

const props = defineProps<{ conversation: Conversation; error: string | null }>()

const firstName = scenario.customer.name.split(' ')[0]

const results = computed(
  () => new Map(props.conversation.messages.flatMap((m) => (m.kind === 'tool' ? [[m.callId, m] as const] : []))),
)
const turns = computed(() =>
  props.conversation.messages.filter((m): m is Exclude<Message, { kind: 'tool' }> => m.kind !== 'tool'),
)
</script>

<template>
  <section class="pane conversation" aria-labelledby="conversation-title">
    <h2 id="conversation-title" class="pane__title">Conversation</h2>
    <p v-if="error" class="conversation__error" role="alert">{{ error }}</p>
    <ol class="conversation__turns" role="list" aria-live="polite" :data-status="conversation.status">
      <li v-for="(turn, index) in turns" :key="index" class="turn">
        <template v-if="turn.kind === 'customer'">
          <h3 class="turn__who">{{ scenario.customer.name }} <span>customer</span></h3>
          <p class="turn__text turn__text--customer">{{ turn.text }}</p>
        </template>
        <template v-else-if="turn.calls.length === 0">
          <h3 class="turn__who">
            Support agent <span>reply to {{ firstName }}</span>
          </h3>
          <p class="turn__text turn__text--reply" data-testid="reply">{{ turn.text }}</p>
        </template>
        <template v-else>
          <h3 class="turn__who">Support agent <span>step</span></h3>
          <p v-if="turn.text" class="turn__thought">{{ turn.text }}</p>
          <ToolStep
            v-for="call in turn.calls"
            :key="call.id"
            :call="call"
            :result="results.get(call.id)"
            :status="conversation.status"
          />
        </template>
      </li>
    </ol>
    <a v-if="conversation.status === 'waiting'" class="conversation__jump" href="#approvals">
      1 refund is waiting for your approval
    </a>
  </section>
</template>

<style scoped>
.conversation {
  min-width: 0;
}

.conversation__error {
  margin: 0 0 16px;
  padding: 8px 12px;
  border: 1px solid var(--cs-reject);
  border-radius: 4px;
  background: var(--cs-surface);
}

.conversation__turns {
  display: grid;
  gap: 24px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.turn {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.turn__who {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
}

.turn__who span {
  margin-left: 4px;
  color: var(--cs-text-muted);
  font-weight: 400;
}

.turn__text,
.turn__thought {
  margin: 0;
  overflow-wrap: anywhere;
}

.turn__text {
  padding: 12px 16px;
  border: 1px solid var(--cs-border);
  border-radius: 4px;
}

.turn__text--customer {
  background: var(--cs-surface-muted);
}

.turn__text--reply {
  background: var(--cs-surface);
  border-color: var(--cs-text);
}

.conversation__jump {
  display: none;
}

@media (max-width: 899px) {
  .conversation__jump {
    position: sticky;
    bottom: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    margin-top: 16px;
    padding: 8px 16px;
    border: 1px solid var(--cs-text);
    border-radius: 4px;
    background: var(--cs-text);
    color: var(--cs-bg);
    font-weight: 500;
    text-align: center;
  }
}
</style>

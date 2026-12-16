<script setup lang="ts">
import { ref } from 'vue'

import { createHttpBackend } from './backend/http'
import { createMockBackend } from './backend/mock'
import AppFooter from './components/AppFooter.vue'
import AppHeader from './components/AppHeader.vue'
import ApprovalsPane from './components/ApprovalsPane.vue'
import ConversationPane from './components/ConversationPane.vue'
import HowItsWired from './components/HowItsWired.vue'
import { useConversation } from './composables/useConversation'

const connected = import.meta.env.VITE_API === '1'
const backend = connected ? createHttpBackend() : createMockBackend()
const { conversation, error, refresh } = useConversation(backend)

/** Remounts the queues, so nothing a reviewer typed or was told survives a reset. */
const generation = ref(0)
const resetting = ref(false)

async function reset() {
  resetting.value = true
  try {
    await backend.reset()
    generation.value++
  } finally {
    resetting.value = false
    await refresh()
  }
}
</script>

<template>
  <div class="app">
    <AppHeader
      :connected="connected"
      :busy="resetting || (conversation.status === 'running' && !error)"
      @reset="reset"
    />
    <main class="app__main">
      <ConversationPane :conversation="conversation" :error="error" />
      <ApprovalsPane :key="generation" :client="backend.client" />
    </main>
    <HowItsWired />
    <AppFooter />
  </div>
</template>

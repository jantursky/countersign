import { onScopeDispose, shallowReadonly, shallowRef } from 'vue'

import type { Backend, Conversation } from '../backend/types'

export function useConversation(backend: Backend) {
  const conversation = shallowRef<Conversation>({ status: 'running', messages: [] })
  const error = shallowRef<string | null>(null)
  let latest = 0

  async function refresh() {
    const request = ++latest
    try {
      const loaded = await backend.load()
      if (request !== latest) return
      // Polling returns a new object every time; keep the old one so nothing re-renders or is re-announced.
      if (JSON.stringify(loaded) !== JSON.stringify(conversation.value)) conversation.value = loaded
      error.value = null
    } catch {
      if (request === latest) error.value = 'The conversation could not be loaded. Is the demo server running?'
    }
  }

  onScopeDispose(backend.subscribe(() => void refresh()))
  void refresh()

  return { conversation: shallowReadonly(conversation), error: shallowReadonly(error), refresh }
}

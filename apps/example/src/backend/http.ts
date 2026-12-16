// [wiring]
import { createApprovalsClient } from 'vue-countersign'

const client = createApprovalsClient({ endpoint: '/api/approvals' })
// [/wiring]

import type { Backend, Conversation } from './types'

const POLL_MS = 500

async function request(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, init)
  if (!response.ok) throw new Error(`${path} answered ${response.status}`)
  return response
}

export function createHttpBackend(): Backend {
  return {
    client,
    load: async () => (await (await request('/api/conversation')).json()) as Conversation,
    subscribe(onChange) {
      const timer = setInterval(onChange, POLL_MS)
      return () => clearInterval(timer)
    },
    async reset() {
      await request('/api/reset', { method: 'POST' })
    },
  }
}

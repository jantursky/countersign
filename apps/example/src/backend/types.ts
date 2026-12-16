import type { ApprovalsClient } from 'vue-countersign'

export interface ToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export type Message =
  | { kind: 'customer'; text: string }
  | { kind: 'agent'; text: string; calls: ToolCall[] }
  | { kind: 'tool'; callId: string; text: string; failed: boolean }

export interface Conversation {
  status: 'running' | 'waiting' | 'finished'
  messages: Message[]
}

export interface Backend {
  client: ApprovalsClient
  load(): Promise<Conversation>
  /** Calls `onChange` whenever the conversation may have changed. Returns unsubscribe. */
  subscribe(onChange: () => void): () => void
  reset(): Promise<void>
}

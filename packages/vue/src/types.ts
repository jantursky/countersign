import type { Approval, Status } from './generated/protocol'

export type { Action, Approval, AuditEvent, Status } from './generated/protocol'

/** Changed fields per action, keyed by the zero-based action index as a string: `{ "0": { "amount": 120 } }`. */
export type Edits = Record<string, Record<string, unknown>>

export interface ApprovalsClient {
  list(query?: { status?: Status[]; limit?: number }): Promise<Approval[]>
  get(id: string): Promise<Approval>
  approve(id: string, body: { version: number; edits?: Edits }): Promise<Approval>
  reject(id: string, body: { version: number; reason?: string }): Promise<Approval>
  /** Calls `onChange` whenever any approval may have changed. Returns a function that stops the subscription. */
  subscribe(onChange: () => void): () => void
}

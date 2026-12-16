import done from '../../../protocol/fixtures/Approval.done.json'
import pending from '../../../protocol/fixtures/Approval.pending.json'
import rejected from '../../../protocol/fixtures/Approval.rejected.json'
import type { Action, Approval } from '../src'

/** Fresh copies of the protocol fixtures, so a test can change them freely. */
export const fixtures = {
  pending: () => structuredClone(pending) as Approval,
  done: () => structuredClone(done) as Approval,
  rejected: () => structuredClone(rejected) as Approval,
}

export function action(overrides: Partial<Action> = {}): Action {
  return { kind: 'tool', args: {}, original_args: {}, editable: [], schema: null, ...overrides }
}

/** The pending fixture with other actions, for cards that need different arguments. */
export function approvalWith(actions: Action[], overrides: Partial<Approval> = {}): Approval {
  return { ...fixtures.pending(), actions, ...overrides }
}

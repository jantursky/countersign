import type { AuditEvent, Status } from './types'

/** Every string the components show. Pass a `Partial<Labels>` through the `labels` prop to translate or reword. */
export interface Labels {
  approve: string
  approveWithChanges: string
  reject: string
  confirmReject: string
  cancel: string
  reason: string
  reasonHint: string
  expires: string
  expired: string
  thread: string
  context: string
  changes: string
  original: string
  edited: string
  noChanges: string
  history: string
  by: string
  decidedBy: string
  rejectionReason: string
  executionError: string
  invalidNumber: string
  invalidInteger: string
  invalidJson: string
  loading: string
  empty: string
  conflict: string
  changed: string
  reviewAgain: string
  statusPending: string
  statusApproved: string
  statusRejected: string
  statusExpired: string
  statusExecuting: string
  statusDone: string
  statusFailed: string
  eventProposed: string
  eventRevised: string
  eventApproved: string
  eventRejected: string
  eventExpired: string
  eventExecutionStarted: string
  eventActionCompleted: string
  eventDone: string
  eventFailed: string
}

export const defaultLabels: Labels = {
  approve: 'Approve',
  approveWithChanges: 'Approve with changes',
  reject: 'Reject',
  confirmReject: 'Reject',
  cancel: 'Cancel',
  reason: 'Reason for rejecting',
  reasonHint: 'Optional. The agent receives it.',
  expires: 'Expires',
  expired: 'Expired',
  thread: 'Thread',
  context: 'Context',
  changes: 'Changes',
  original: 'Original',
  edited: 'Edited',
  noChanges: 'No changes.',
  history: 'History',
  by: 'by',
  decidedBy: 'Decided by',
  rejectionReason: 'Reason',
  executionError: 'Execution failed',
  invalidNumber: 'Enter a number.',
  invalidInteger: 'Enter a whole number.',
  invalidJson: 'Enter valid JSON.',
  loading: 'Loading…',
  empty: 'Nothing to review.',
  conflict: 'This approval changed since you opened it. Check it again before deciding.',
  changed: 'The agent changed this request while it was open. Read it again before you decide.',
  reviewAgain: 'Show me the new request',
  statusPending: 'Pending',
  statusApproved: 'Approved',
  statusRejected: 'Rejected',
  statusExpired: 'Expired',
  statusExecuting: 'Executing',
  statusDone: 'Done',
  statusFailed: 'Failed',
  eventProposed: 'Proposed',
  eventRevised: 'Revised',
  eventApproved: 'Approved',
  eventRejected: 'Rejected',
  eventExpired: 'Expired',
  eventExecutionStarted: 'Execution started',
  eventActionCompleted: 'Action completed',
  eventDone: 'Done',
  eventFailed: 'Failed',
}

export const resolveLabels = (labels: Partial<Labels> | undefined): Labels => ({ ...defaultLabels, ...labels })

export const statusLabel = (labels: Labels, status: Status): string =>
  ({
    pending: labels.statusPending,
    approved: labels.statusApproved,
    rejected: labels.statusRejected,
    expired: labels.statusExpired,
    executing: labels.statusExecuting,
    done: labels.statusDone,
    failed: labels.statusFailed,
  })[status]

export const eventLabel = (labels: Labels, type: AuditEvent['type']): string =>
  ({
    proposed: labels.eventProposed,
    revised: labels.eventRevised,
    approved: labels.eventApproved,
    rejected: labels.eventRejected,
    expired: labels.eventExpired,
    execution_started: labels.eventExecutionStarted,
    action_completed: labels.eventActionCompleted,
    done: labels.eventDone,
    failed: labels.eventFailed,
  })[type]

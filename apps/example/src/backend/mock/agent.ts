import scenario from '../../../scenario.json'
import type { Approval } from 'vue-countersign'
import type { Proposal } from './approvals'
import type { Message } from '../types'

// The same script as server/model.py, with the tool messages langgraph-countersign would produce.
const { order, agent, replies } = scenario

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match))

const call = (text: string, name: string, args: Record<string, unknown>): Message => ({
  kind: 'agent',
  text,
  calls: [{ id: `call_${name}`, name, args }],
})

const toolResult = (name: string, text: string, failed = false): Message => ({
  kind: 'tool',
  callId: `call_${name}`,
  text,
  failed,
})

const refundArgs = { order_id: order.id, amount: order.amount }

/** What happens before anyone is asked. */
export const opening: Message[] = [
  { kind: 'customer', text: scenario.customer.message },
  call(agent.lookup, 'lookup_order', { order_id: order.id }),
  toolResult('lookup_order', order.summary),
  call(agent.propose, 'refund', refundArgs),
]

export const refundTitle = (args: Record<string, unknown>) => `Refund ${String(args.amount)} € for order ${order.id}`

export const refundProposal = (threadId: string): Proposal => ({
  id: `apr_${threadId}`,
  title: refundTitle(refundArgs),
  threadId,
  action: {
    kind: 'refund',
    args: refundArgs,
    editable: ['amount'],
    schema: {
      type: 'object',
      properties: {
        order_id: { type: 'string' },
        amount: { type: 'number', exclusiveMinimum: 0, maximum: order.amount },
      },
      required: ['order_id', 'amount'],
    },
  },
})

export function validateEdit(_field: string, value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Input should be a valid number'
  if (value <= 0) return 'Input should be greater than 0'
  if (value > order.amount) return `Input should be less than or equal to ${order.amount}`
  return null
}

export function rejectedResult(approval: Approval): Message {
  const reason = approval.reason ? ` Reason: ${approval.reason}` : ''
  return toolResult('refund', `Not executed. A human reviewer rejected this action.${reason}`, true)
}

export function refundResult(args: Record<string, unknown>): Message {
  const amount = Number(args.amount)
  const done = fill(scenario.refund, { amount, order_id: order.id })
  return toolResult(
    'refund',
    amount === order.amount
      ? done
      : `A human reviewer changed the arguments before approving: ${JSON.stringify({ amount })}\n${done}`,
  )
}

export function reply(approval: Approval): Message {
  let text: string
  if (approval.status === 'rejected') {
    text = approval.reason ? fill(replies.rejectedWithReason, { reason: approval.reason }) : replies.rejected
  } else {
    const amount = Number(approval.actions[0]?.args.amount)
    text = fill(amount === order.amount ? replies.approved : replies.edited, { amount, proposed: order.amount })
  }
  return { kind: 'agent', text, calls: [] }
}

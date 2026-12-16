import scenario from '../../../scenario.json'
import type { Approval } from 'vue-countersign'
import type { Backend, Conversation, Message } from '../types'
import { opening, refundProposal, refundResult, rejectedResult, reply, validateEdit, refundTitle } from './agent'
import { createMockApprovals } from './approvals'

const STEP_MS = 600

export function createMockBackend(): Backend {
  let conversation: Conversation = { status: 'running', messages: [] }
  let run = 0
  const listeners = new Set<() => void>()

  const update = (status: Conversation['status'], ...added: Message[]) => {
    conversation = { status, messages: [...conversation.messages, ...added] }
    listeners.forEach((listener) => listener())
  }

  /** Waits one step. False if "Start over" was pressed in the meantime, so the caller stops. */
  const step = async (current: number) => {
    await new Promise((resolve) => setTimeout(resolve, STEP_MS))
    return current === run
  }

  const approvals = createMockApprovals({
    reviewer: scenario.reviewer,
    validate: validateEdit,
    title: refundTitle,
    onDecided: (approval) => void resume(approval),
  })

  async function start() {
    const current = ++run
    conversation = { status: 'running', messages: [] }
    approvals.clear()
    for (const [index, message] of opening.entries()) {
      if (index > 0 && !(await step(current))) return
      update('running', message)
    }
    approvals.propose(refundProposal(`support-${current}`))
    update('waiting')
  }

  async function resume(approval: Approval) {
    const current = run
    update('running')
    if (!(await step(current))) return
    if (approval.status === 'rejected') update('running', rejectedResult(approval))
    else approvals.execute(approval.id, (args) => update('running', refundResult(args)))
    if (!(await step(current))) return
    update('finished', reply(approval))
  }

  void start()

  return {
    client: approvals.client,
    load: () => Promise.resolve(conversation),
    subscribe(onChange) {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
    reset() {
      void start()
      return Promise.resolve()
    },
  }
}

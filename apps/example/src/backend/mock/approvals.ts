import {
  type Action,
  type Approval,
  type ApprovalsClient,
  type AuditEvent,
  CountersignRequestError,
} from 'vue-countersign'

export interface Proposal {
  id: string
  title: string
  threadId: string
  action: Pick<Action, 'kind' | 'args' | 'editable' | 'schema'>
}

export interface MockApprovalsOptions {
  reviewer: string
  /** Why an edited value is not acceptable, or null when it is. */
  validate: (field: string, value: unknown) => string | null
  onDecided: (approval: Approval) => void
  /** The title for edited arguments, as the guard renders it. */
  title: (args: Record<string, unknown>) => string
}

export interface MockApprovals {
  client: ApprovalsClient
  propose(proposal: Proposal): void
  /** Runs an approved action with its approved arguments and records the steps the router would. */
  execute(id: string, run: (args: Record<string, unknown>) => void): void
  clear(): void
}

const event = (type: AuditEvent['type'], by: string | null = null, data: AuditEvent['data'] = {}): AuditEvent => ({
  type,
  at: new Date().toISOString(),
  by,
  data,
})

/** The router's behaviour from protocol/README.md, in memory: versions, 404, 409 and 422. */
export function createMockApprovals(options: MockApprovalsOptions): MockApprovals {
  const approvals = new Map<string, Approval>()
  const listeners = new Set<() => void>()
  const announce = () => listeners.forEach((listener) => listener())

  const find = (id: string): Approval => {
    const approval = approvals.get(id)
    if (!approval) throw new CountersignRequestError(404, `no approval '${id}'`)
    return approval
  }

  const pending = (id: string, version: number): Approval => {
    const approval = find(id)
    if (approval.status !== 'pending') throw new CountersignRequestError(409, `approval is already ${approval.status}`)
    if (approval.version !== version)
      throw new CountersignRequestError(409, `approval is at version ${approval.version}, not ${version}`)
    return approval
  }

  const save = (current: Approval, change: Partial<Approval>, added: AuditEvent): Approval => {
    const next = { ...current, ...change, version: current.version + 1, events: [...current.events, added] }
    approvals.set(next.id, next)
    announce()
    return structuredClone(next)
  }

  const decided = (approval: Approval): Approval => {
    options.onDecided(approval)
    return approval
  }

  function applyEdits(approval: Approval, edits: Record<string, Record<string, unknown>>) {
    const actions = structuredClone(approval.actions)
    const changes: Record<string, Record<string, { from: unknown; to: unknown }>> = {}
    for (const [index, fields] of Object.entries(edits)) {
      const action = actions[Number(index)]
      if (!action) throw new CountersignRequestError(422, `there is no action ${index}`)
      for (const [field, value] of Object.entries(fields)) {
        if (!action.editable.includes(field)) throw new CountersignRequestError(422, `not editable: ${field}`)
        const problem = options.validate(field, value)
        if (problem) throw new CountersignRequestError(422, `${field}: ${problem}`)
        if (action.args[field] !== value) (changes[index] ??= {})[field] = { from: action.args[field], to: value }
        action.args[field] = value
      }
    }
    return { actions, changes }
  }

  const client: ApprovalsClient = {
    list: (query = {}) =>
      Promise.resolve(
        structuredClone(
          [...approvals.values()]
            .reverse()
            .filter((approval) => !query.status || query.status.includes(approval.status))
            .slice(0, query.limit),
        ),
      ),
    get: (id) => Promise.resolve().then(() => structuredClone(find(id))),
    approve: (id, body) =>
      Promise.resolve().then(() => {
        const current = pending(id, body.version)
        const { actions, changes } = applyEdits(current, body.edits ?? {})
        const approved = event('approved', options.reviewer, Object.keys(changes).length > 0 ? { edits: changes } : {})
        return decided(
          save(
            current,
            {
              status: 'approved',
              title: actions[0] && Object.keys(changes).length > 0 ? options.title(actions[0].args) : current.title,
              actions,
              decided_at: approved.at,
              decided_by: options.reviewer,
            },
            approved,
          ),
        )
      }),
    reject: (id, body) =>
      Promise.resolve().then(() => {
        const current = pending(id, body.version)
        const reason = body.reason ?? ''
        const rejected = event('rejected', options.reviewer, { reason })
        return decided(
          save(
            current,
            { status: 'rejected', reason, decided_at: rejected.at, decided_by: options.reviewer },
            rejected,
          ),
        )
      }),
    subscribe(onChange) {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },
  }

  return {
    client,
    propose({ id, title, threadId, action }) {
      const proposed = event('proposed')
      approvals.set(id, {
        id,
        status: 'pending',
        version: 1,
        title,
        actions: [{ ...structuredClone(action), original_args: structuredClone(action.args) }],
        context: {},
        thread_id: threadId,
        created_at: proposed.at,
        expires_at: null,
        decided_at: null,
        decided_by: null,
        reason: null,
        error: null,
        events: [proposed],
      })
      announce()
    },
    execute(id, run) {
      let current = save(find(id), { status: 'executing' }, event('execution_started'))
      current.actions.forEach((action, index) => {
        run(action.args)
        current = save(current, {}, event('action_completed', null, { index, kind: action.kind }))
      })
      save(current, { status: 'done' }, event('done'))
    },
    clear() {
      approvals.clear()
      announce()
    },
  }
}

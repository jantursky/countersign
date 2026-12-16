import { computed, type MaybeRefOrGetter, onScopeDispose, type Ref, ref, shallowRef, toValue, watch } from 'vue'

import { createApprovalsClient, CountersignRequestError, toError } from './client'
import type { Approval, ApprovalsClient, Edits, Status } from './types'

export interface UseApprovalsOptions {
  /** URL the router is mounted at. Ignored when `client` is given. */
  endpoint?: string
  client?: ApprovalsClient
  /** Statuses to list. All when undefined. */
  status?: MaybeRefOrGetter<Status[] | undefined>
  /** Refresh whenever the server announces a change. */
  live?: boolean
}

export interface UseApprovals {
  approvals: Readonly<Ref<readonly Approval[]>>
  loading: Readonly<Ref<boolean>>
  /** Why the last refresh failed. Decisions report their errors by rejecting instead. */
  error: Readonly<Ref<Error | null>>
  refresh: () => Promise<void>
  approve: (approval: Approval, edits?: Edits) => Promise<Approval>
  reject: (approval: Approval, reason?: string) => Promise<Approval>
}

function resolveClient(options: UseApprovalsOptions): ApprovalsClient {
  if (options.client) return options.client
  if (options.endpoint !== undefined) return createApprovalsClient({ endpoint: options.endpoint })
  throw new Error('useApprovals needs an endpoint or a client')
}

export function useApprovals(options: UseApprovalsOptions): UseApprovals {
  const client = resolveClient(options)

  const approvals = shallowRef<readonly Approval[]>([])
  const loading = ref(false)
  const error = shallowRef<Error | null>(null)
  const status = () => toValue(options.status)
  const inflight = new Map<string, Promise<Approval>>()

  /** Puts a fresh copy of one approval into the list, or takes it out when the status filter no longer matches. */
  const put = (approval: Approval) => {
    const filter = status()
    const keep = filter === undefined || filter.includes(approval.status)
    const index = approvals.value.findIndex((item) => item.id === approval.id)
    if (index === -1) return
    approvals.value = keep
      ? approvals.value.map((item, i) => (i === index ? approval : item))
      : approvals.value.filter((item) => item.id !== approval.id)
  }

  const remove = (id: string) => {
    approvals.value = approvals.value.filter((item) => item.id !== id)
  }

  let running: Promise<void> | null = null
  let again = false
  // Counts decisions, so that a list requested before one is not allowed to undo it.
  let decisions = 0

  async function load() {
    loading.value = true
    again = true
    while (again) {
      again = false
      const filter = status()
      const before = decisions
      try {
        const list = await client.list(filter ? { status: filter } : {})
        if (decisions !== before) {
          again = true
          continue
        }
        approvals.value = list
        error.value = null
      } catch (cause) {
        error.value = toError(cause)
      }
    }
    loading.value = false
  }

  /** Reloads the list. Calls during a reload make one more reload after it instead of running in parallel. */
  function refresh(): Promise<void> {
    if (running) {
      again = true
    } else {
      running = load().finally(() => {
        running = null
      })
    }
    return running
  }

  async function reload(id: string) {
    try {
      put(await client.get(id))
    } catch (cause) {
      if (cause instanceof CountersignRequestError && cause.status === 404) remove(id)
    }
  }

  /** One request per approval at a time: a second call while one is pending gets the same promise. */
  function decide(approval: Approval, send: () => Promise<Approval>): Promise<Approval> {
    const pending = inflight.get(approval.id)
    if (pending) return pending
    const request = (async () => {
      try {
        const updated = await send()
        decisions++
        put(updated)
        return updated
      } catch (cause) {
        // Someone else decided, it expired or it was revised. Show the current state and let the reviewer decide again.
        if (cause instanceof CountersignRequestError && cause.status === 409) await reload(approval.id)
        throw cause
      } finally {
        inflight.delete(approval.id)
      }
    })()
    inflight.set(approval.id, request)
    return request
  }

  watch(() => status()?.join(), refresh, { immediate: true })
  // Server-side rendering never disposes the scope, so a stream opened there would stay open.
  if (options.live && typeof window !== 'undefined') onScopeDispose(client.subscribe(() => void refresh()))

  return {
    approvals: computed(() => approvals.value),
    loading: computed(() => loading.value),
    error: computed(() => error.value),
    refresh,
    approve: (approval, edits) =>
      decide(approval, () =>
        client.approve(
          approval.id,
          edits && Object.keys(edits).length > 0 ? { version: approval.version, edits } : { version: approval.version },
        ),
      ),
    reject: (approval, reason) =>
      decide(approval, () =>
        client.reject(approval.id, reason ? { version: approval.version, reason } : { version: approval.version }),
      ),
  }
}

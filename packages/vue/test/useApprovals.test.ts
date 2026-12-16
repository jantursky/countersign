import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import { type Approval, createApprovalsClient, CountersignRequestError, type Status, useApprovals } from '../src'
import { fixtures } from './fixtures'
import { createFakeServer, json } from './server'

const scopes: ReturnType<typeof effectScope>[] = []

function setup(options: Parameters<typeof useApprovals>[0]) {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(() => useApprovals(options))!
}

function served(approvals: Approval[] = [fixtures.pending()]) {
  const server = createFakeServer(approvals)
  return { server, client: createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch }) }
}

afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop())
  vi.unstubAllGlobals()
})

describe('useApprovals', () => {
  it('does not let a list requested before a decision bring the approval back', async () => {
    const pending = fixtures.pending()
    let release: (list: Approval[]) => void = () => undefined
    const list = vi
      .fn<() => Promise<Approval[]>>()
      .mockResolvedValueOnce([pending])
      .mockReturnValueOnce(new Promise((resolve) => (release = resolve)))
      .mockResolvedValue([])
    const approved: Approval = { ...pending, status: 'approved', version: 2 }
    const api = setup({
      status: ['pending'],
      client: {
        list,
        get: () => Promise.resolve(approved),
        approve: () => Promise.resolve(approved),
        reject: () => Promise.resolve(approved),
        subscribe: () => () => undefined,
      },
    })
    await flushPromises()
    const refreshing = api.refresh()
    await api.approve(pending)
    expect(api.approvals.value).toEqual([])
    release([pending])
    await refreshing
    expect(api.approvals.value).toEqual([])
    expect(list).toHaveBeenCalledTimes(3)
  })

  it('needs an endpoint or a client', () => {
    expect(() => setup({})).toThrow('useApprovals needs an endpoint or a client')
  })

  it('loads on start and creates a client from an endpoint', async () => {
    const server = createFakeServer([fixtures.pending()])
    vi.stubGlobal('fetch', server.fetch)
    const { approvals, loading, error } = setup({ endpoint: '/approvals', status: ['pending'] })
    expect(loading.value).toBe(true)
    await flushPromises()
    expect(loading.value).toBe(false)
    expect(error.value).toBeNull()
    expect(approvals.value.map((approval) => approval.id)).toEqual(['apr_refund_1042'])
    expect(server.requests[0]!.path).toBe('/approvals?status=pending')
  })

  it('reloads when the status filter changes, not when it is only a new array', async () => {
    const { server, client } = served([fixtures.pending(), { ...fixtures.done(), id: 'apr_done' }])
    const status = ref<Status[] | undefined>(['pending'])
    const { approvals } = setup({ client, status })
    await flushPromises()
    status.value = ['pending']
    await flushPromises()
    expect(server.requests).toHaveLength(1)
    status.value = undefined
    await flushPromises()
    expect(server.requests.map((request) => request.path)).toEqual(['/approvals?status=pending', '/approvals'])
    expect(approvals.value).toHaveLength(2)
  })

  it('runs one more refresh after a running one instead of two at once', async () => {
    const { server, client } = served()
    const { refresh } = setup({ client })
    const calls = [refresh(), refresh(), refresh()]
    await Promise.all(calls)
    // The initial load, then one more for the calls made while it ran.
    expect(server.requests).toHaveLength(2)
  })

  it('keeps the last list and reports a failed refresh', async () => {
    const { server, client } = served()
    const { approvals, error, refresh } = setup({ client })
    await flushPromises()
    server.queued.push(() => json(500, { detail: 'Database is down' }))
    await refresh()
    expect(error.value).toBeInstanceOf(CountersignRequestError)
    expect(error.value!.message).toBe('Database is down')
    expect(approvals.value).toHaveLength(1)
    await refresh()
    expect(error.value).toBeNull()
  })

  it('approves with the version it saw and only sends edits when there are some', async () => {
    const { server, client } = served()
    const { approvals, approve } = setup({ client, status: ['pending'] })
    await flushPromises()
    const approved = await approve(approvals.value[0]!, {})
    expect(server.requests[1]!.body).toEqual({ version: 1 })
    expect(approved.status).toBe('approved')
    // It no longer matches the filter.
    expect(approvals.value).toEqual([])
  })

  it('sends edits and keeps a decided approval in an unfiltered list', async () => {
    const { server, client } = served()
    const { approvals, approve } = setup({ client })
    await flushPromises()
    await approve(approvals.value[0]!, { '0': { amount: 120 } })
    expect(server.requests[1]!.body).toEqual({ version: 1, edits: { '0': { amount: 120 } } })
    expect(approvals.value[0]).toMatchObject({ status: 'approved', version: 2 })
    expect(approvals.value[0]!.actions[0]!.args.amount).toBe(120)
  })

  it('rejects with a reason, and without one when it is empty', async () => {
    const { server, client } = served([fixtures.pending(), { ...fixtures.pending(), id: 'second' }])
    const { approvals, reject } = setup({ client })
    await flushPromises()
    await reject(approvals.value[0]!, 'Ask for a photo first.')
    await reject(approvals.value[1]!, '')
    expect(server.requests.slice(1).map((request) => request.body)).toEqual([
      { version: 1, reason: 'Ask for a photo first.' },
      { version: 1 },
    ])
  })

  it('sends one request for a decision made twice while the first is running', async () => {
    const { server, client } = served()
    const { approvals, approve } = setup({ client })
    await flushPromises()
    const approval = approvals.value[0]!
    const [first, second] = [approve(approval), approve(approval)]
    expect(second).toBe(first)
    await first
    expect(server.requests.filter((request) => request.method === 'POST')).toHaveLength(1)
  })

  it('reloads the approval on 409 and never retries the decision', async () => {
    const { server, client } = served()
    const { approvals, approve } = setup({ client })
    await flushPromises()
    const seen = approvals.value[0]!
    server.change(seen.id, (approval) => (approval.actions[0]!.args.amount = 150))

    await expect(approve(seen)).rejects.toMatchObject({ status: 409 })
    expect(server.requests.map(({ method, path }) => `${method} ${path}`).slice(1)).toEqual([
      'POST /approvals/apr_refund_1042/approve',
      'GET /approvals/apr_refund_1042',
    ])
    expect(approvals.value[0]).toMatchObject({ version: 2, status: 'pending' })
    expect(approvals.value[0]!.actions[0]!.args.amount).toBe(150)
  })

  it('drops an approval that is gone when reloading after a 409, and keeps it on other reload errors', async () => {
    const { server, client } = served()
    const { approvals, approve } = setup({ client })
    await flushPromises()
    const seen = approvals.value[0]!
    server.queued.push(
      () => json(409, { detail: 'Expired' }),
      () => json(500, { detail: 'Oops' }),
    )
    await expect(approve(seen)).rejects.toMatchObject({ status: 409 })
    expect(approvals.value).toHaveLength(1)

    server.queued.push(
      () => json(409, { detail: 'Expired' }),
      () => json(404, { detail: 'Gone' }),
    )
    await expect(approve(seen)).rejects.toMatchObject({ status: 409 })
    expect(approvals.value).toEqual([])
  })

  it('passes other decision errors through without reloading', async () => {
    const { server, client } = served()
    const { approvals, approve } = setup({ client })
    await flushPromises()
    server.queued.push(() => json(422, { detail: 'amount: must be at most 150' }))
    await expect(approve(approvals.value[0]!, { '0': { amount: 999 } })).rejects.toThrow('amount: must be at most 150')
    expect(server.requests).toHaveLength(2)
  })

  it('ignores a decided approval that is not in the list', async () => {
    const { client } = served()
    const { approvals, approve } = setup({ client, status: ['done'] })
    await flushPromises()
    expect(approvals.value).toEqual([])
    await approve(fixtures.pending())
    expect(approvals.value).toEqual([])
  })

  it('refreshes on server events when live and unsubscribes when the scope ends', async () => {
    const { server, client } = served()
    setup({ client, live: true })
    await vi.waitFor(() => expect(server.openStreams()).toBe(1))
    const before = server.requests.length
    server.announce()
    await vi.waitFor(() => expect(server.requests.length).toBe(before + 1))
    scopes.pop()!.stop()
    expect(server.openStreams()).toBe(0)
  })

  it('does not subscribe unless live', async () => {
    const { client } = served()
    const subscribe = vi.spyOn(client, 'subscribe')
    setup({ client })
    await flushPromises()
    expect(subscribe).not.toHaveBeenCalled()
  })
})

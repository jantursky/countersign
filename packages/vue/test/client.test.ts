import { afterEach, describe, expect, it, vi } from 'vitest'

import { createApprovalsClient, CountersignRequestError } from '../src'
import { errorMessage, toError } from '../src/client'
import { fixtures } from './fixtures'
import { createFakeServer, json } from './server'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('createApprovalsClient', () => {
  it('builds the router URLs and sends JSON', async () => {
    const server = createFakeServer([fixtures.pending()])
    const client = createApprovalsClient({ endpoint: '/approvals/', fetch: server.fetch })
    const pending = fixtures.pending()

    expect(await client.list()).toEqual([pending])
    expect(await client.list({ status: ['pending', 'done'], limit: 10 })).toEqual([pending])
    expect(await client.get(pending.id)).toEqual(pending)
    await client.approve(pending.id, { version: 1, edits: { '0': { amount: 120 } } })

    expect(server.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /approvals',
      'GET /approvals?status=pending&status=done&limit=10',
      'GET /approvals/apr_refund_1042',
      'POST /approvals/apr_refund_1042/approve',
    ])
    const post = server.requests[3]!
    expect(post.headers.get('Content-Type')).toBe('application/json')
    expect(post.headers.get('Accept')).toBe('application/json')
    expect(post.body).toEqual({ version: 1, edits: { '0': { amount: 120 } } })
  })

  it('escapes ids in paths', async () => {
    const server = createFakeServer([])
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
    await expect(client.reject('a/b?', { version: 1 })).rejects.toThrow()
    expect(server.requests[0]!.path).toBe('/approvals/a%2Fb%3F/reject')
  })

  it('sends static headers and headers from a function on every request', async () => {
    const server = createFakeServer([fixtures.pending()])
    let token = 'one'
    const dynamic = createApprovalsClient({
      endpoint: '/approvals',
      fetch: server.fetch,
      headers: () => Promise.resolve({ Authorization: `Bearer ${token}` }),
    })
    await dynamic.list()
    token = 'two'
    await dynamic.list()
    await createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch, headers: { 'X-Team': 'ops' } }).list()
    expect(server.requests.map((request) => request.headers.get('Authorization'))).toEqual([
      'Bearer one',
      'Bearer two',
      null,
    ])
    expect(server.requests[2]!.headers.get('X-Team')).toBe('ops')
  })

  it('uses the global fetch when none is given', async () => {
    const server = createFakeServer([fixtures.pending()])
    vi.stubGlobal('fetch', server.fetch)
    expect(await createApprovalsClient({ endpoint: '/approvals' }).list()).toHaveLength(1)
  })

  it('turns non-2xx responses into CountersignRequestError with the router detail', async () => {
    const server = createFakeServer([fixtures.done()])
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
    const error = await client.approve('apr_refund_1042', { version: 5 }).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(CountersignRequestError)
    expect(error).toMatchObject({ name: 'CountersignRequestError', status: 409 })
    expect((error as Error).message).toBe('Approval changed since it was loaded.')

    server.queued.push(() => new Response('Bad gateway', { status: 502, statusText: 'Bad Gateway' }))
    await expect(client.list()).rejects.toMatchObject({ status: 502, message: 'Bad Gateway' })
  })
})

describe('errorMessage', () => {
  it('reads string and validation details and falls back to the status', () => {
    expect(errorMessage(404, 'Not Found', { detail: 'Unknown approval.' })).toBe('Unknown approval.')
    expect(
      errorMessage(422, 'Unprocessable', { detail: [{ msg: 'amount too high' }, { msg: 'no reason' }, 'odd'] }),
    ).toBe('amount too high; no reason')
    expect(errorMessage(422, 'Unprocessable', { detail: [] })).toBe('Unprocessable')
    expect(errorMessage(500, '', undefined)).toBe('Request failed with status 500')
  })
})

describe('toError', () => {
  it('keeps errors and wraps anything else', () => {
    const error = new TypeError('offline')
    expect(toError(error)).toBe(error)
    expect(toError('offline')).toEqual(new Error('offline'))
  })
})

describe('subscribe', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('calls back on changed events and stops on unsubscribe', async () => {
    const server = createFakeServer([fixtures.pending()])
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch, headers: { 'X-Team': 'ops' } })
    const onChange = vi.fn()
    const stop = client.subscribe(onChange)
    await vi.waitFor(() => expect(server.openStreams()).toBe(1))
    const request = server.requests[0]!
    expect(request.path).toBe('/approvals/events')
    expect(request.headers.get('Accept')).toBe('text/event-stream')
    expect(request.headers.get('X-Team')).toBe('ops')

    server.announce()
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    stop()
    expect(server.openStreams()).toBe(0)
    server.announce()
    await tick()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('reconnects with backoff and catches up on what it missed', async () => {
    vi.useFakeTimers()
    const server = createFakeServer([])
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
    server.queued.push(
      () => json(503, { detail: 'Starting' }),
      () => Promise.reject(new TypeError('offline')),
    )
    const onChange = vi.fn()
    const stop = client.subscribe(onChange)

    await vi.advanceTimersByTimeAsync(0)
    expect(server.requests).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(server.requests).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1999)
    expect(server.requests).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(server.openStreams()).toBe(1)
    // The first connection that works has nothing to catch up on.
    expect(onChange).not.toHaveBeenCalled()

    server.dropStreams()
    await vi.advanceTimersByTimeAsync(1000)
    expect(server.openStreams()).toBe(1)
    expect(onChange).toHaveBeenCalledTimes(1)

    stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(server.requests).toHaveLength(4)
  })

  it('does not reconnect after unsubscribing while a retry is waiting', async () => {
    vi.useFakeTimers()
    const server = createFakeServer([])
    server.queued.push(() => json(401, { detail: 'Sign in' }))
    const stop = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch }).subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(server.requests).toHaveLength(1)
  })
})

describe('shared event stream', () => {
  it('opens one connection for all subscribers and closes it with the last one', async () => {
    const signals: AbortSignal[] = []
    const client = createApprovalsClient({
      endpoint: '/shared',
      fetch: (_input, init) => {
        signals.push(init!.signal!)
        return new Promise<Response>(() => undefined)
      },
    })
    const first = client.subscribe(() => undefined)
    const second = client.subscribe(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(signals).toHaveLength(1)
    first()
    expect(signals[0]!.aborted).toBe(false)
    second()
    expect(signals[0]!.aborted).toBe(true)
    const third = client.subscribe(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(signals).toHaveLength(2)
    third()
  })
})

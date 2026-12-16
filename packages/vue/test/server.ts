import type { Approval, Edits } from '../src'

export interface RecordedRequest {
  method: string
  path: string
  body: unknown
  headers: Headers
}

/**
 * The router's HTTP behaviour from protocol/README.md, in memory, as a `fetch`.
 * Shared by the unit and the browser tests, so both talk to the real client.
 */
export interface FakeServer {
  fetch: typeof fetch
  requests: RecordedRequest[]
  approvals: Map<string, Approval>
  /** Responses to return instead of the router's, one per request, in order. */
  queued: (() => Response | Promise<Response>)[]
  /** Changes an approval as another reviewer or the agent would, and announces it. */
  change(id: string, update: (approval: Approval) => void): void
  /** Sends `event: changed` to every open stream. */
  announce(): void
  /** Ends every open stream, as a server restart would. */
  dropStreams(): void
  openStreams(): number
}

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

export function createFakeServer(initial: Approval[], base = '/approvals'): FakeServer {
  const approvals = new Map(initial.map((approval) => [approval.id, structuredClone(approval)]))
  const streams = new Set<ReadableStreamDefaultController<Uint8Array>>()
  const encoder = new TextEncoder()
  const requests: RecordedRequest[] = []
  const queued: FakeServer['queued'] = []

  const send = (text: string) => {
    for (const stream of streams) stream.enqueue(encoder.encode(text))
  }

  const events = (signal: AbortSignal | null | undefined) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c
        streams.add(c)
        c.enqueue(encoder.encode(': ping\r\n\r\n'))
      },
      cancel() {
        streams.delete(controller)
      },
    })
    signal?.addEventListener('abort', () => {
      if (!streams.delete(controller)) return
      controller.error(new DOMException('The operation was aborted.', 'AbortError'))
    })
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  }

  const decide = (approval: Approval, body: { version?: number; edits?: Edits; reason?: string }, approve: boolean) => {
    if (approval.status !== 'pending' || body.version !== approval.version)
      return json(409, { detail: 'Approval changed since it was loaded.' })
    const at = new Date().toISOString()
    if (approve) {
      for (const [index, fields] of Object.entries(body.edits ?? {})) {
        const action = approval.actions[Number(index)]
        if (!action) return json(422, { detail: `No action ${index}.` })
        for (const [field, value] of Object.entries(fields)) {
          if (!action.editable.includes(field)) return json(422, { detail: `${field} is not editable.` })
          action.args[field] = value
        }
      }
      approval.status = 'approved'
      approval.events.push({ type: 'approved', at, by: 'reviewer', data: body.edits ? { edits: body.edits } : {} })
    } else {
      approval.status = 'rejected'
      approval.reason = body.reason ?? null
      approval.events.push({ type: 'rejected', at, by: 'reviewer', data: { reason: body.reason ?? '' } })
    }
    approval.version += 1
    approval.decided_at = at
    approval.decided_by = 'reviewer'
    send('event: changed\r\ndata: {}\r\n\r\n')
    return json(200, approval)
  }

  const route = (method: string, url: URL, body: unknown, signal: AbortSignal | null | undefined): Response => {
    const path = url.pathname.slice(base.length)
    if (method === 'GET' && path === '/events') return events(signal)
    if (method === 'GET' && path === '') {
      const statuses = url.searchParams.getAll('status')
      const items = [...approvals.values()]
        .filter((approval) => statuses.length === 0 || statuses.includes(approval.status))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
      return json(200, { items: items.slice(0, Number(url.searchParams.get('limit') ?? 50)) })
    }
    const match = /^\/([^/]+)(?:\/(approve|reject))?$/.exec(path)
    const approval = match ? approvals.get(decodeURIComponent(match[1]!)) : undefined
    if (!match || !approval) return json(404, { detail: 'Not found.' })
    if (method === 'GET' && !match[2]) return json(200, approval)
    if (method === 'POST' && match[2]) return decide(approval, body as never, match[2] === 'approve')
    return json(405, { detail: 'Method not allowed.' })
  }

  // The client only ever passes URL strings.
  const fetchFn = (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input, 'http://localhost')
    const method = init?.method ?? 'GET'
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    requests.push({ method, path: url.pathname + url.search, body, headers: new Headers(init?.headers) })
    if (init?.signal?.aborted) return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'))
    const next = queued.shift()
    return Promise.resolve(next ? next() : route(method, url, body, init?.signal))
  }

  return {
    fetch: fetchFn as typeof fetch,
    requests,
    approvals,
    queued,
    change(id, update) {
      const approval = approvals.get(id)!
      update(approval)
      approval.version += 1
      send('event: changed\r\ndata: {}\r\n\r\n')
    },
    announce: () => send('event: changed\r\ndata: {}\r\n\r\n'),
    dropStreams() {
      for (const stream of streams) stream.close()
      streams.clear()
    },
    openStreams: () => streams.size,
  }
}

import { backoff, createEventParser } from './sse'
import type { Approval, ApprovalsClient } from './types'

export interface ApprovalsClientOptions {
  /** URL the router is mounted at, for example `/approvals`. */
  endpoint: string
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch
  /** Sent with every request, including the event stream. A function is called per request, so tokens can rotate. */
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>)
}

/** A response outside 2xx. `message` is the router's `detail` when it sent one. */
export class CountersignRequestError extends Error {
  override name = 'CountersignRequestError'

  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Reads FastAPI's `{"detail": ...}`, which is a string from the router and a list from request validation. */
export function errorMessage(status: number, statusText: string, body: unknown): string {
  const detail = typeof body === 'object' && body !== null && 'detail' in body ? body.detail : undefined
  if (typeof detail === 'string' && detail !== '') return detail
  if (Array.isArray(detail)) {
    const messages = detail.flatMap((item: unknown) =>
      typeof item === 'object' && item !== null && 'msg' in item && typeof item.msg === 'string' ? [item.msg] : [],
    )
    if (messages.length > 0) return messages.join('; ')
  }
  return statusText || `Request failed with status ${status}`
}

async function readError(response: Response): Promise<CountersignRequestError> {
  const text = await response.text()
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  return new CountersignRequestError(response.status, errorMessage(response.status, response.statusText, body))
}

export function createApprovalsClient(options: ApprovalsClientOptions): ApprovalsClient {
  const base = options.endpoint.replace(/\/+$/, '')
  // Looked up per call, so a fetch replaced after the client was created is still used.
  const fetchFn: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const headers = async (accept: string): Promise<Headers> => {
    const result = new Headers(typeof options.headers === 'function' ? await options.headers() : options.headers)
    result.set('Accept', accept)
    return result
  }

  async function call(path: string, body?: object): Promise<unknown> {
    const requestHeaders = await headers('application/json')
    if (body) requestHeaders.set('Content-Type', 'application/json')
    const init: RequestInit = body
      ? { method: 'POST', headers: requestHeaders, body: JSON.stringify(body) }
      : { headers: requestHeaders }
    const response = await fetchFn(base + path, init)
    if (!response.ok) throw await readError(response)
    return response.json()
  }

  const item = (id: string) => `/${encodeURIComponent(id)}`

  function listen(onChange: () => void): () => void {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    let connectedBefore = false

    const connect = async () => {
      try {
        const response = await fetchFn(`${base}/events`, {
          headers: await headers('text/event-stream'),
          signal: controller.signal,
        })
        if (!response.ok || !response.body) throw await readError(response)
        // Changes made while the stream was down were never announced.
        if (connectedBefore) onChange()
        connectedBefore = true
        attempt = 0
        const parse = createEventParser((name) => {
          if (name === 'changed') onChange()
        })
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          parse(decoder.decode(value, { stream: true }))
        }
      } catch {
        // Network errors, aborts and refused connections all end in the same retry below.
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void connect(), backoff(attempt++))
    }

    void connect()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }

  // Browsers allow few connections per origin, so all subscribers share one stream.
  const subscribers = new Set<{ notify: () => void }>()
  let close: (() => void) | undefined

  return {
    async list(query = {}) {
      const params = new URLSearchParams()
      query.status?.forEach((status) => params.append('status', status))
      if (query.limit !== undefined) params.set('limit', String(query.limit))
      const search = params.toString()
      const list = (await call(search ? `?${search}` : '')) as { items: Approval[] }
      return list.items
    },
    get: async (id) => (await call(item(id))) as Approval,
    approve: async (id, body) => (await call(`${item(id)}/approve`, body)) as Approval,
    reject: async (id, body) => (await call(`${item(id)}/reject`, body)) as Approval,

    subscribe(onChange) {
      const subscriber = { notify: onChange }
      subscribers.add(subscriber)
      close ??= listen(() => subscribers.forEach(({ notify }) => notify()))
      return () => {
        subscribers.delete(subscriber)
        if (subscribers.size > 0) return
        close?.()
        close = undefined
      }
    },
  }
}

export const toError = (value: unknown): Error => (value instanceof Error ? value : new Error(String(value)))

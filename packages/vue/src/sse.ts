/**
 * Splits a `text/event-stream` into event names, fed chunk by chunk as they arrive.
 * Only names matter here: the router sends `event: changed` with an empty payload.
 */
export function createEventParser(onEvent: (name: string) => void): (chunk: string) => void {
  let buffer = ''
  let name = ''
  let hasData = false

  const line = (text: string) => {
    if (text === '') {
      // A blank line ends an event. Events without data are not dispatched, as in EventSource.
      if (hasData) onEvent(name || 'message')
      name = ''
      hasData = false
    } else if (text.startsWith('event:')) {
      name = text.slice(6).trim()
    } else if (text.startsWith('data:') || text === 'data') {
      hasData = true
    }
  }

  let endedWithCR = false

  return (chunk) => {
    // A "\r\n" split across two chunks is one line break, not two.
    const text = endedWithCR && chunk.startsWith('\n') ? chunk.slice(1) : chunk
    endedWithCR = chunk.endsWith('\r')
    const lines = (buffer + text).split(/\r\n|\r|\n/)
    buffer = lines.pop() ?? ''
    lines.forEach(line)
  }
}

/** Delay before reconnect attempt `attempt` (0-based): 1 s, 2 s, 4 s … capped at 30 s. */
export const backoff = (attempt: number): number => Math.min(1000 * 2 ** attempt, 30_000)

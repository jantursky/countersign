import { describe, expect, it } from 'vitest'

import { backoff, createEventParser } from '../src/sse'

const parse = (...chunks: string[]) => {
  const names: string[] = []
  const feed = createEventParser((name) => names.push(name))
  chunks.forEach(feed)
  return names
}

describe('createEventParser', () => {
  it('reads named events and skips comments', () => {
    expect(parse(': ping\n\nevent: changed\ndata: {}\n\n')).toEqual(['changed'])
  })

  it('handles every line ending, also a CRLF split across chunks', () => {
    expect(parse('event: changed\r\ndata: {}\r\n\r\n')).toEqual(['changed'])
    expect(parse('event: changed\rdata: {}\r\r')).toEqual(['changed'])
    expect(parse('event: changed\r', '\ndata: {}\r', '\n\r', '\n')).toEqual(['changed'])
  })

  it('waits for the end of an event that arrives in pieces', () => {
    const names: string[] = []
    const feed = createEventParser((name) => names.push(name))
    feed('event: chan')
    feed('ged\ndata: {}\n')
    expect(names).toEqual([])
    feed('\n')
    expect(names).toEqual(['changed'])
  })

  it('names events without a type "message" and drops events without data', () => {
    expect(parse('data\n\nevent: changed\n\n')).toEqual(['message'])
  })
})

describe('backoff', () => {
  it('doubles from one second up to thirty', () => {
    expect([0, 1, 2, 3, 4, 5, 10].map(backoff)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000])
  })
})

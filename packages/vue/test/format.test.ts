import { describe, expect, it } from 'vitest'

import { changedFields, eventChanges, eventText, formatDateTime, formatValue, isBlock } from '../src/format'

describe('formatValue', () => {
  it('shows strings as they are and everything else as JSON', () => {
    expect(formatValue('<b>1042</b>')).toBe('<b>1042</b>')
    expect(formatValue(180)).toBe('180')
    expect(formatValue(null)).toBe('null')
    expect(formatValue(undefined)).toBe('')
    expect(formatValue({ a: 1 })).toBe('{\n  "a": 1\n}')
  })

  it('puts objects and multi-line text in blocks', () => {
    expect(isBlock({})).toBe(true)
    expect(isBlock('a\nb')).toBe(true)
    expect(isBlock('ab')).toBe(false)
    expect(isBlock(null)).toBe(false)
  })
})

describe('formatDateTime', () => {
  it('formats in the given locale and leaves what it cannot read', () => {
    expect(formatDateTime('2026-12-16T09:00:00Z', 'en-GB')).toMatch(/16 Dec 2026/)
    expect(formatDateTime('soon', 'en')).toBe('soon')
  })
})

describe('changedFields', () => {
  it('lists added, removed and changed fields', () => {
    expect(changedFields({ a: 1, b: 2, c: [1] }, { a: 1, b: 3, c: [1], d: 4 })).toEqual(['b', 'd'])
  })
})

describe('event data', () => {
  it('reads recorded edits and tolerates other shapes', () => {
    expect(eventChanges({ edits: { '0': { amount: { from: 180, to: 120 } }, '1': 'x' } })).toEqual([
      { key: '0.amount', field: 'amount', from: 180, to: 120 },
    ])
    expect(eventChanges({ edits: { '0': { amount: 5 } } })).toEqual([
      { key: '0.amount', field: 'amount', from: undefined, to: undefined },
    ])
    expect(eventChanges({})).toEqual([])
  })

  it('reads text fields', () => {
    expect(eventText({ reason: 'No photo' }, 'reason')).toBe('No photo')
    expect(eventText({ reason: 3 }, 'reason')).toBeUndefined()
  })
})

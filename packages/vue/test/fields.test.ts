import { describe, expect, it } from 'vitest'

import { fieldChoices, fieldKind, formState, initialDrafts, parseDraft, sameValue, toDraft } from '../src/fields'
import { action, fixtures } from './fixtures'

const typed = (properties: Record<string, unknown>, args: Record<string, unknown>) =>
  action({ args, original_args: args, editable: Object.keys(args), schema: { type: 'object', properties } })

describe('fieldKind', () => {
  it('follows the schema', () => {
    const subject = typed(
      {
        amount: { type: 'number' },
        count: { type: 'integer' },
        notify: { type: 'boolean' },
        note: { type: ['string', 'null'] },
        limit: { anyOf: [{ type: 'null' }, { type: 'integer' }] },
        tags: { type: 'array' },
        reason: { enum: ['damaged', 'late'] },
      },
      { amount: 1, count: 1, notify: true, note: null, limit: null, tags: [], reason: 'late' },
    )
    expect(subject.editable.map((field) => fieldKind(subject, field))).toEqual([
      'number',
      'integer',
      'boolean',
      'text',
      'integer',
      'json',
      'choice',
    ])
    expect(fieldChoices(subject, 'reason')).toEqual(['damaged', 'late'])
    expect(fieldChoices(subject, 'amount')).toBeUndefined()
  })

  it('falls back to the value without a schema, and never narrows numbers to integers', () => {
    const subject = action({
      args: { amount: 180, body: 'Hi\nthere', title: 'Hi', flag: false, meta: { a: 1 }, gone: null },
      editable: ['amount', 'body', 'title', 'flag', 'meta', 'gone', 'missing'],
    })
    expect(subject.editable.map((field) => fieldKind(subject, field))).toEqual([
      'number',
      'multiline',
      'text',
      'boolean',
      'json',
      'text',
      'text',
    ])
  })

  it('ignores a schema without usable properties', () => {
    const subject = action({ args: { a: 1 }, editable: ['a'], schema: { properties: { a: 'number' } } })
    expect(fieldKind(subject, 'a')).toBe('number')
    expect(fieldKind(action({ args: { a: 1 }, schema: { properties: [] } }), 'a')).toBe('number')
  })
})

describe('drafts', () => {
  it('round-trip every kind', () => {
    expect(toDraft('number', 180)).toBe('180')
    expect(toDraft('integer', null)).toBe('')
    expect(toDraft('boolean', 'yes')).toBe(false)
    expect(toDraft('choice', 2)).toBe('2')
    expect(toDraft('json', { a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}')
    expect(toDraft('text', 7)).toBe('')
    expect(parseDraft('number', ' 120.5 ')).toEqual({ ok: true, value: 120.5 })
    expect(parseDraft('integer', '3')).toEqual({ ok: true, value: 3 })
    expect(parseDraft('boolean', true)).toEqual({ ok: true, value: true })
    expect(parseDraft('choice', '"late"')).toEqual({ ok: true, value: 'late' })
    expect(parseDraft('text', 'as typed ')).toEqual({ ok: true, value: 'as typed ' })
  })

  it('flags input that is not a value of the kind', () => {
    expect(parseDraft('number', '')).toEqual({ ok: false, error: 'invalidNumber' })
    expect(parseDraft('number', '12abc')).toEqual({ ok: false, error: 'invalidNumber' })
    expect(parseDraft('integer', '1.5')).toEqual({ ok: false, error: 'invalidInteger' })
    expect(parseDraft('json', '{')).toEqual({ ok: false, error: 'invalidJson' })
  })
})

describe('sameValue', () => {
  it('compares JSON values deeply', () => {
    expect(sameValue({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true)
    expect(sameValue({ a: 1 }, { b: 1 })).toBe(false)
    expect(sameValue({ a: 1 }, { a: 1, b: 2 })).toBe(false)
    expect(sameValue([1, 2], [1])).toBe(false)
    expect(sameValue(1, '1')).toBe(false)
    expect(sameValue(null, {})).toBe(false)
  })
})

describe('formState', () => {
  const { actions } = fixtures.pending()

  it('sends nothing when nothing changed', () => {
    const state = formState(actions, initialDrafts(actions))
    expect(state).toEqual({ edits: {}, current: [actions[0]!.args], errors: [{}], valid: true })
  })

  it('sends only changed editable fields, numbers as numbers', () => {
    const state = formState(actions, [{ amount: '120' }])
    expect(state.edits).toEqual({ '0': { amount: 120 } })
    expect(state.current).toEqual([{ order_id: '1042', amount: 120 }])
  })

  it('does not count a different spelling of the same value as an edit', () => {
    expect(formState(actions, [{ amount: '180.0' }]).edits).toEqual({})
  })

  it('reports invalid fields and keeps the value that would run', () => {
    const state = formState(actions, [{ amount: 'lots' }])
    expect(state).toMatchObject({ edits: {}, errors: [{ amount: 'invalidNumber' }], valid: false })
    expect(state.current[0]).toEqual(actions[0]!.args)
  })

  it('keys edits by action index and skips fields without a draft', () => {
    const second = action({ args: { to: 'a@b.c', body: 'Hi' }, editable: ['to', 'body'] })
    const state = formState([actions[0]!, second], [{}, { body: 'Hello' }])
    expect(state.edits).toEqual({ '1': { body: 'Hello' } })
  })
})

import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { ArgumentDiff, AuditTrail } from '../../src'
import { fixtures } from '../fixtures'

describe('ArgumentDiff', () => {
  it('strikes the old value and names both for screen readers', () => {
    const diff = mount(ArgumentDiff, {
      props: {
        original: { amount: 180, order_id: '1042', gone: true },
        current: { amount: 120, order_id: '1042', added: 'x' },
      },
    })
    const rows = diff.findAll('.cs-diff__row')
    expect(rows.map((row) => row.find('dt').text())).toEqual(['amount', 'gone', 'added'])
    expect(rows[0]!.find('del').text()).toBe('Original: 180')
    expect(rows[0]!.find('ins').text()).toBe('Edited: 120')
    expect(rows[1]!.find('ins').exists()).toBe(false)
    expect(rows[2]!.find('del').exists()).toBe(false)
  })

  it('says when nothing changed, in the given labels', () => {
    const diff = mount(ArgumentDiff, {
      props: { original: { a: 1 }, current: { a: 1 }, labels: { noChanges: 'Same.' } },
    })
    expect(diff.text()).toBe('Same.')
  })
})

describe('AuditTrail', () => {
  it('lists events with who, when and what changed', () => {
    const trail = mount(AuditTrail, { props: { events: fixtures.done().events, locale: 'en-GB' } })
    const events = trail.findAll('.cs-audit__event')
    expect(events.map((event) => event.find('.cs-audit__type').text())).toEqual([
      'Proposed',
      'Approved',
      'Execution started',
      'Action completed',
      'Done',
    ])
    expect(events[0]!.find('.cs-audit__by').exists()).toBe(false)
    expect(events[1]!.find('.cs-audit__by').text()).toBe('by marek')
    expect(events[1]!.find('time').attributes('datetime')).toBe('2026-12-16T09:04:00Z')
    expect(events[1]!.find('.cs-audit__changes').text()).toMatch(/amount\s*Original: 180\s*Edited: 120/)
  })

  it('shows rejection reasons and execution errors', () => {
    const trail = mount(AuditTrail, {
      props: {
        events: [
          ...fixtures.rejected().events,
          { type: 'failed', at: '2026-12-16T09:05:00Z', by: null, data: { error: 'Card declined' } },
        ],
        labels: { eventFailed: 'Fehlgeschlagen' },
      },
    })
    expect(trail.text()).toContain('Reason: Ask for a photo first.')
    expect(trail.text()).toContain('Execution failed: Card declined')
    expect(trail.text()).toContain('Fehlgeschlagen')
  })
})

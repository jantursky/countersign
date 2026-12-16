import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { h, nextTick } from 'vue'

import { type Approval, ApprovalCard, type Edits } from '../../src'
import { action, approvalWith, fixtures } from '../fixtures'

const wrappers: { unmount: () => void }[] = []

function mountCard(approval: Approval, props: Record<string, unknown> = {}, slots = {}) {
  const wrapper = mount(ApprovalCard, {
    props: { approval, locale: 'en-GB', ...props },
    slots,
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
})

describe('ApprovalCard', () => {
  it('shows the title, status, expiry, context and every argument', () => {
    const card = mountCard(fixtures.pending())
    expect(card.find('h3').text()).toBe('Refund 180 € for order 1042')
    expect(card.find('.cs-status').text()).toBe('Pending')
    expect(card.find('.cs-card__expiry time').attributes('datetime')).toBe('2026-12-17T09:00:00Z')
    expect(card.find('.cs-card__meta').text()).toContain('Thread ticket-1042')
    expect(card.find('.cs-card__context').text()).toContain('The jacket arrived with a torn sleeve.')
    const rows = card.findAll('.cs-action .cs-args__row').map((row) => row.find('dt').text())
    expect(rows).toEqual(['order_id', 'amount'])
    expect(card.find('.cs-action').text()).toContain('1042')
    // Only `amount` is editable, and its label points at its input.
    const input = card.find('input')
    expect(card.find(`label[for="${input.attributes('id')}"]`).text()).toBe('amount')
    expect((input.element as HTMLInputElement).value).toBe('180')
    expect(input.attributes('inputmode')).toBe('decimal')
  })

  it('renders agent-provided content as text', () => {
    const script = '<img src=x onerror="alert(1)">'
    const card = mountCard(
      approvalWith([action({ kind: script, args: { note: script, nested: { html: script } } })], {
        title: script,
        context: { [script]: script },
      }),
    )
    expect(card.find('img').exists()).toBe(false)
    expect(card.find('h3').text()).toBe(script)
    expect(card.find('.cs-action .cs-value').text()).toBe(script)
    expect(card.find('.cs-card__context dt').text()).toBe(script)
  })

  it('emits only the changed fields, numbers as numbers', async () => {
    const card = mountCard(fixtures.pending())
    const approve = card.find('.cs-button--approve')
    expect(approve.text()).toBe('Approve')
    await card.find('input').setValue('120')
    expect(approve.text()).toBe('Approve with changes')
    expect(card.find('.cs-action__changes del').text()).toContain('180')
    expect(card.find('.cs-action__changes ins').text()).toContain('120')
    await approve.trigger('click')
    expect(card.emitted<[Edits]>('approve')).toEqual([[{ '0': { amount: 120 } }]])
  })

  it('approves without edits as an empty object', async () => {
    const card = mountCard(fixtures.pending())
    await card.find('.cs-button--approve').trigger('click')
    expect(card.emitted('approve')).toEqual([[{}]])
  })

  it('blocks approval while an input does not parse, and says why', async () => {
    const card = mountCard(fixtures.pending())
    const input = card.find('input')
    await input.setValue('12x')
    const message = card.find('.cs-field-error')
    expect(message.text()).toBe('Enter a number.')
    expect(input.attributes('aria-invalid')).toBe('true')
    expect(input.attributes('aria-describedby')).toBe(message.attributes('id'))
    const approve = card.find('.cs-button--approve')
    expect(approve.attributes('disabled')).toBeDefined()
    await approve.trigger('click')
    expect(card.emitted('approve')).toBeUndefined()
  })

  it('edits each kind of field with a fitting input', async () => {
    const card = mountCard(
      approvalWith([
        action({
          args: { notify: false, reason: 'late', body: 'Hi\nthere', tags: ['a'], count: 2, subject: 'Hello' },
          original_args: { notify: false, reason: 'late', body: 'Hi\nthere', tags: ['a'], count: 2, subject: 'Hello' },
          editable: ['notify', 'reason', 'body', 'tags', 'count', 'subject'],
          schema: { properties: { reason: { enum: ['late', 'damaged'] }, count: { type: 'integer' } } },
        }),
      ]),
    )
    await card.find('input[type="checkbox"]').setValue(true)
    await card.find('select').setValue('"damaged"')
    const [body, tags] = card.findAll('textarea')
    await body!.setValue('Hi')
    await tags!.setValue('["a", "b"]')
    expect(tags!.classes()).toContain('cs-input--code')
    const count = card.find('input[inputmode="numeric"]')
    await count.setValue('2.5')
    expect(card.find('.cs-field-error').text()).toBe('Enter a whole number.')
    await count.setValue('3')
    await card.find('input[autocomplete="off"]:not([inputmode])').setValue('Hello again')
    await card.find('.cs-button--approve').trigger('click')
    expect(card.emitted<[Edits]>('approve')![0]![0]).toEqual({
      '0': { notify: true, reason: 'damaged', body: 'Hi', tags: ['a', 'b'], count: 3, subject: 'Hello again' },
    })
  })

  it('keeps unsaved edits through a refresh of the same version, and drops them on a new one', async () => {
    const approval = fixtures.pending()
    const card = mountCard(approval)
    await card.find('input').setValue('120')
    await card.setProps({ approval: { ...structuredClone(approval), context: { refreshed: true } } })
    expect((card.find('input').element as HTMLInputElement).value).toBe('120')

    const revised = structuredClone(approval)
    revised.version = 2
    revised.actions[0]!.args.amount = 150
    await card.setProps({ approval: revised })
    expect((card.find('input').element as HTMLInputElement).value).toBe('150')
  })

  it('opens the reason field first, moves focus into it and back', async () => {
    const card = mountCard(fixtures.pending())
    expect(card.find('textarea').exists()).toBe(false)
    await card.find('.cs-button--reject').trigger('click')
    await nextTick()
    const reason = card.find('textarea')
    expect(document.activeElement).toBe(reason.element)
    expect(card.find(`label[for="${reason.attributes('id')}"]`).text()).toBe('Reason for rejecting')
    expect(reason.attributes('maxlength')).toBe('4000')

    await reason.trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(card.find('textarea').exists()).toBe(false)
    expect(document.activeElement).toBe(card.find('.cs-button--reject').element)

    await card.find('.cs-button--reject').trigger('click')
    await card.find('textarea').setValue('  Ask for a photo first. ')
    await card.find('.cs-button--reject-confirm').trigger('click')
    expect(card.emitted('reject')).toEqual([['Ask for a photo first.']])
  })

  it('cancels a rejection with the cancel button', async () => {
    const card = mountCard(fixtures.pending())
    await card.find('.cs-button--reject').trigger('click')
    await card.findAll('.cs-reject button').at(1)!.trigger('click')
    await nextTick()
    expect(card.find('.cs-reject').exists()).toBe(false)
  })

  it('does nothing while busy, keeping buttons focusable', async () => {
    const card = mountCard(fixtures.pending(), { busy: true })
    const approve = card.find('.cs-button--approve')
    expect(approve.attributes('aria-disabled')).toBe('true')
    expect(approve.attributes('disabled')).toBeUndefined()
    expect(card.find('input').attributes('disabled')).toBeDefined()
    await approve.trigger('click')
    await card.find('.cs-button--reject').trigger('click')
    expect(card.emitted('approve')).toBeUndefined()
    expect(card.find('textarea').exists()).toBe(false)

    await card.setProps({ busy: false })
    await card.find('.cs-button--reject').trigger('click')
    await card.setProps({ busy: true })
    expect(card.find('textarea').attributes('readonly')).toBeDefined()
    await card.find('.cs-button--reject-confirm').trigger('click')
    await card.findAll('.cs-reject button').at(1)!.trigger('click')
    expect(card.emitted('reject')).toBeUndefined()
    expect(card.find('.cs-reject').exists()).toBe(true)
  })

  it('forgets the reason when it shows another approval', async () => {
    const card = mountCard(fixtures.pending())
    await card.find('.cs-button--reject').trigger('click')
    await card.find('textarea').setValue('No')
    await card.setProps({ approval: { ...fixtures.pending(), id: 'other' } })
    expect(card.find('.cs-reject').exists()).toBe(false)
    await card.find('.cs-button--reject').trigger('click')
    expect((card.find('textarea').element as HTMLTextAreaElement).value).toBe('')
  })

  it('shows a decided approval read-only, with what ran and who decided', () => {
    const card = mountCard(fixtures.done())
    expect(card.find('.cs-status').text()).toBe('Done')
    expect(card.find('input').exists()).toBe(false)
    expect(card.find('button').exists()).toBe(false)
    expect(card.find('.cs-card__expiry').exists()).toBe(false)
    expect(card.find('.cs-action__changes').text()).toMatch(/180.*120/)
    expect(card.find('.cs-card__outcome').text()).toContain('marek')
    expect(card.find('.cs-card__outcome time').attributes('datetime')).toBe('2026-12-16T09:04:00Z')
    expect(card.findAll('.cs-audit__event')).toHaveLength(5)
  })

  it('shows the rejection reason and execution errors', () => {
    expect(mountCard(fixtures.rejected()).find('.cs-card__outcome').text()).toContain('Ask for a photo first.')
    const failed = mountCard({ ...fixtures.done(), status: 'failed', decided_by: null, error: 'Card declined' })
    expect(failed.find('.cs-card__outcome').text()).toBe('Execution failedCard declined')
  })

  it('marks an approval past its expiry', () => {
    const card = mountCard({ ...fixtures.pending(), expires_at: '2020-01-01T00:00:00Z', thread_id: null })
    expect(card.find('.cs-card__expiry').text()).toMatch(/^Expired/)
    expect(card.find('.cs-card__meta').text()).not.toContain('Thread')
  })

  it('leaves out empty sections', () => {
    const card = mountCard({ ...fixtures.pending(), context: {}, expires_at: null, thread_id: null, events: [] })
    expect(card.find('.cs-card__context').exists()).toBe(false)
    expect(card.find('.cs-card__meta').exists()).toBe(false)
    expect(card.find('details').exists()).toBe(false)
  })

  it('uses the context slot and custom labels', () => {
    const card = mountCard(
      fixtures.pending(),
      { labels: { approve: 'Schválit', statusPending: 'Čeká' } },
      { context: ({ approval }: { approval: Approval }) => h('p', { class: 'custom' }, approval.thread_id ?? '') },
    )
    expect(card.find('.custom').text()).toBe('ticket-1042')
    expect(card.find('.cs-card__context').exists()).toBe(false)
    expect(card.find('.cs-button--approve').text()).toBe('Schválit')
    expect(card.find('.cs-status').text()).toBe('Čeká')
    expect(card.find('.cs-button--reject').text()).toBe('Reject')
  })
})

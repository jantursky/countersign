import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'

import { type Approval, ApprovalQueue, createApprovalsClient, CountersignRequestError } from '../../src'
import { fixtures } from '../fixtures'
import { createFakeServer, json } from '../server'

const wrappers: { unmount: () => void }[] = []

function setup(approvals: Approval[] = [fixtures.pending()], props: Record<string, unknown> = {}, slots = {}) {
  const server = createFakeServer(approvals)
  const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
  const queue = mount(ApprovalQueue, { props: { client, locale: 'en-GB', ...props }, slots, attachTo: document.body })
  wrappers.push(queue)
  return { server, queue }
}

const second = (): Approval => ({
  ...fixtures.pending(),
  id: 'apr_second',
  title: 'Refund 40 € for order 1043',
  created_at: '2026-12-16T08:00:00Z',
})
const posts = (server: ReturnType<typeof createFakeServer>) =>
  server.requests.filter((request) => request.method === 'POST')

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.unstubAllGlobals()
})

describe('ApprovalQueue', () => {
  it('lists pending approvals by default, live', async () => {
    const { server, queue } = setup([fixtures.pending(), { ...fixtures.done(), id: 'apr_done' }])
    expect(queue.text()).toContain('Loading…')
    await flushPromises()
    expect(server.requests[0]!.path).toBe('/approvals?status=pending')
    expect(queue.findAll('.cs-card')).toHaveLength(1)
    await vi.waitFor(() => expect(server.openStreams()).toBe(1))
  })

  it('accepts an endpoint instead of a client', async () => {
    const server = createFakeServer([fixtures.pending()])
    vi.stubGlobal('fetch', server.fetch)
    const queue = mount(ApprovalQueue, { props: { endpoint: '/approvals', status: ['pending', 'done'] } })
    wrappers.push(queue)
    await flushPromises()
    expect(server.requests[0]!.path).toBe('/approvals?status=pending&status=done')
    expect(queue.findAll('.cs-card')).toHaveLength(1)
  })

  it('shows the empty state, replaceable through a slot', async () => {
    expect((await settled(setup([]).queue)).text()).toBe('Nothing to review.')
    const custom = setup([], { labels: { empty: 'unused' } }, { empty: () => h('p', 'All clear') })
    expect((await settled(custom.queue)).text()).toBe('All clear')
  })

  it('approves with edits, emits decided and drops the card from a pending list', async () => {
    const { server, queue } = setup([fixtures.pending(), second()])
    await flushPromises()
    await queue.find('input').setValue('120')
    await queue.find('.cs-button--approve').trigger('click')
    await flushPromises()
    expect(posts(server)[0]!.body).toEqual({ version: 1, edits: { '0': { amount: 120 } } })
    const decided = queue.emitted<[Approval]>('decided')!
    expect(decided[0]![0]).toMatchObject({ id: 'apr_refund_1042', status: 'approved' })
    expect(queue.findAll('.cs-card')).toHaveLength(1)
    // Focus went to the card that took its place.
    expect(document.activeElement?.textContent).toBe('Refund 40 € for order 1043')
  })

  it('rejects with a reason', async () => {
    const { server, queue } = setup()
    await flushPromises()
    await queue.find('.cs-button--reject').trigger('click')
    await queue.find('textarea').setValue('Ask for a photo first.')
    await queue.find('.cs-button--reject-confirm').trigger('click')
    await flushPromises()
    expect(posts(server)[0]!.body).toEqual({ version: 1, reason: 'Ask for a photo first.' })
    expect(queue.text()).toBe('Nothing to review.')
    // The last card is gone, so focus moves to the queue itself.
    expect(document.activeElement).toBe(queue.element)
  })

  it('keeps a decided card in a list that shows decided ones, focusing its title', async () => {
    const { queue } = setup([fixtures.pending()], { status: ['pending', 'approved'] })
    await flushPromises()
    const button = queue.find('.cs-button--approve').element as HTMLButtonElement
    button.focus()
    await queue.find('.cs-button--approve').trigger('click')
    await flushPromises()
    expect(queue.find('.cs-status').text()).toBe('Approved')
    expect(document.activeElement).toBe(queue.find('h3').element)
  })

  it('sends one request for a double click', async () => {
    const { server, queue } = setup()
    await flushPromises()
    const approve = queue.find('.cs-button--approve')
    void approve.trigger('click')
    void approve.trigger('click')
    await flushPromises()
    expect(posts(server)).toHaveLength(1)
  })

  it('on 409 reloads the approval, keeps the card and says so without retrying', async () => {
    const { server, queue } = setup()
    await flushPromises()
    await queue.find('input').setValue('120')
    server.approvals.get('apr_refund_1042')!.version = 2
    server.approvals.get('apr_refund_1042')!.actions[0]!.args.amount = 150

    const approve = queue.find('.cs-button--approve')
    ;(approve.element as HTMLButtonElement).focus()
    await approve.trigger('click')
    await flushPromises()
    expect(posts(server)).toHaveLength(1)
    expect(server.requests.at(-1)!.path).toBe('/approvals/apr_refund_1042')
    const alert = queue.find('.cs-queue__item .cs-alert')
    expect(alert.text()).toBe('This approval changed since you opened it. Check it again before deciding.')
    expect(queue.find('[role="alert"]').text()).toBe(alert.text())
    // New version: the form shows the new amount, and focus stayed on the button.
    expect((queue.find('input').element as HTMLInputElement).value).toBe('150')
    expect(document.activeElement?.textContent).toBe('Show me the new request')
    const [error] = queue.emitted<[Error]>('error')![0]!
    expect(error).toBeInstanceOf(CountersignRequestError)

    // Deciding takes an explicit second look, and the next attempt clears the message.
    expect(queue.find('.cs-button--approve').exists()).toBe(false)
    await queue
      .findAll('button')
      .find((button) => button.text() === 'Show me the new request')!
      .trigger('click')
    await queue.find('.cs-button--approve').trigger('click')
    await flushPromises()
    expect(queue.find('.cs-alert').exists()).toBe(false)
  })

  it('shows the message at the top when the approval left the list after a 409', async () => {
    const { server, queue } = setup([fixtures.pending(), second()])
    await flushPromises()
    server.approvals.get('apr_refund_1042')!.status = 'approved'
    await queue.find('.cs-button--approve').trigger('click')
    await flushPromises()
    expect(queue.findAll('.cs-card')).toHaveLength(1)
    const stray = queue.find('.cs-queue > .cs-alert')
    expect(stray.text()).toBe(
      'Refund 180 € for order 1042: This approval changed since you opened it. Check it again before deciding.',
    )
    // A later successful decision clears it.
    await queue.find('.cs-button--approve').trigger('click')
    await flushPromises()
    expect(queue.find('.cs-alert').exists()).toBe(false)
  })

  it('shows other decision errors as the router worded them', async () => {
    const { server, queue } = setup()
    await flushPromises()
    server.queued.push(() => json(422, { detail: 'amount: must be at most 150' }))
    await queue.find('.cs-button--approve').trigger('click')
    await flushPromises()
    expect(queue.find('.cs-queue__item .cs-alert').text()).toBe('amount: must be at most 150')
  })

  it('reports a failed load', async () => {
    const server = createFakeServer([])
    server.queued.push(() => json(403, { detail: 'Not a reviewer' }))
    const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
    const queue = mount(ApprovalQueue, { props: { client } })
    wrappers.push(queue)
    await flushPromises()
    await nextTick()
    expect(queue.find('.cs-alert').text()).toBe('Not a reviewer')
    expect(queue.find('[role="alert"]').text()).toBe('Not a reviewer')
    expect(queue.emitted<[Error]>('error')![0]![0]).toMatchObject({ status: 403 })
  })

  it('refreshes on a server event without losing unsaved edits', async () => {
    const { server, queue } = setup()
    await flushPromises()
    await vi.waitFor(() => expect(server.openStreams()).toBe(1))
    await queue.find('input').setValue('120')
    const loads = server.requests.length
    server.change('apr_refund_1042', () => {})
    await vi.waitFor(() => expect(server.requests.length).toBe(loads + 1))
    await flushPromises()
    // The version changed, so the form starts over and waits for the reviewer to look again.
    expect((queue.find('input').element as HTMLInputElement).value).toBe('180')
    expect(queue.text()).toContain('The agent changed this request')
    expect(queue.find('.cs-button--approve').exists()).toBe(false)
    expect(posts(server)).toHaveLength(0)
    await queue
      .findAll('button')
      .find((button) => button.text() === 'Show me the new request')!
      .trigger('click')
    expect(queue.find('.cs-button--approve').exists()).toBe(true)

    await queue.find('input').setValue('120')
    server.announce()
    await vi.waitFor(() => expect(server.requests.length).toBe(loads + 2))
    await flushPromises()
    expect((queue.find('input').element as HTMLInputElement).value).toBe('120')
  })

  it('passes the context slot and labels to each card', async () => {
    const { queue } = setup(
      [fixtures.pending()],
      { labels: { approve: 'OK' } },
      {
        context: ({ approval }: { approval: Approval }) => h('p', { class: 'ctx' }, approval.id),
      },
    )
    await flushPromises()
    expect(queue.find('.ctx').text()).toBe('apr_refund_1042')
    expect(queue.find('.cs-button--approve').text()).toBe('OK')
  })

  it('closes the event stream on unmount', async () => {
    const { server, queue } = setup()
    await vi.waitFor(() => expect(server.openStreams()).toBe(1))
    queue.unmount()
    wrappers.pop()
    expect(server.openStreams()).toBe(0)
  })
})

async function settled<T>(wrapper: T): Promise<T> {
  await flushPromises()
  return wrapper
}

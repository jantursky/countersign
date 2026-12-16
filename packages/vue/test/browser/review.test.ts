import '../../src/style.css'

import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { page, server as runner, userEvent } from 'vitest/browser'

import { type Approval, ApprovalQueue, createApprovalsClient } from '../../src'
import { fixtures } from '../fixtures'
import { createFakeServer } from '../server'

const wrappers: { unmount: () => void }[] = []

function setup(approvals: Approval[] = [fixtures.pending()]) {
  const server = createFakeServer(approvals)
  const client = createApprovalsClient({ endpoint: '/approvals', fetch: server.fetch })
  const host = document.createElement('main')
  document.body.append(host)
  const queue = mount(ApprovalQueue, { props: { client, locale: 'en-GB' }, attachTo: host })
  wrappers.push({
    unmount: () => {
      queue.unmount()
      host.remove()
    },
  })
  return { server, queue }
}

// WebKit on macOS moves focus to buttons only with Option held, like Safari with its default settings.
const tab = (shift = false) =>
  runner.browser === 'webkit'
    ? userEvent.keyboard(shift ? '{Shift>}{Alt>}{Tab}{/Alt}{/Shift}' : '{Alt>}{Tab}{/Alt}')
    : userEvent.tab({ shift })

const posts = (server: ReturnType<typeof createFakeServer>) =>
  server.requests.filter((request) => request.method === 'POST').map((request) => request.body)

beforeEach(async () => {
  await page.viewport(1024, 768)
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
})

describe('reviewing in a real browser', () => {
  it('edits 180 to 120 and approves', async () => {
    const { server } = setup()
    const amount = page.getByLabelText('amount')
    await expect.element(amount).toHaveValue('180')
    await amount.fill('120')
    await expect.element(page.getByText('Original: 180')).toBeInTheDocument()
    await page.getByRole('button', { name: 'Approve with changes' }).click()
    await expect.poll(() => posts(server)).toEqual([{ version: 1, edits: { '0': { amount: 120 } } }])
    await expect.element(page.getByText('Nothing to review.')).toBeVisible()
  })

  it('rejects with a reason, focusing the reason field when it opens', async () => {
    const { server } = setup()
    await page.getByRole('button', { name: 'Reject' }).click()
    const reason = page.getByLabelText('Reason for rejecting')
    await expect.element(reason).toHaveFocus()
    await userEvent.keyboard('Ask for a photo first.')
    await page.getByRole('button', { name: 'Reject' }).click()
    await expect.poll(() => posts(server)).toEqual([{ version: 1, reason: 'Ask for a photo first.' }])
  })

  it('works with the keyboard alone', async () => {
    const { server } = setup()
    const amount = page.getByLabelText('amount')
    await expect.element(amount).toBeInTheDocument()
    ;(amount.element() as HTMLInputElement).focus()
    await userEvent.keyboard('{Control>}a{/Control}{Meta>}a{/Meta}{Backspace}150')
    await expect.element(amount).toHaveValue('150')

    // Past the history disclosure to Reject, open it with Enter, then Escape returns focus to it.
    await tab()
    await expect.element(page.getByText('History')).toHaveFocus()
    await tab()
    await expect.element(page.getByRole('button', { name: 'Approve with changes' })).toHaveFocus()
    await tab()
    const reject = page.getByRole('button', { name: 'Reject' })
    await expect.element(reject).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByLabelText('Reason for rejecting')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('button', { name: 'Reject' })).toHaveFocus()

    // Back to Approve and press it with Space.
    await tab(true)
    await userEvent.keyboard(' ')
    await expect.poll(() => posts(server)).toEqual([{ version: 1, edits: { '0': { amount: 150 } } }])
  })

  it('sends one request for a double click', async () => {
    const { server } = setup()
    await page.getByRole('button', { name: 'Approve' }).dblClick()
    await expect.element(page.getByText('Nothing to review.')).toBeVisible()
    expect(posts(server)).toHaveLength(1)
  })

  it('reloads on 409, says so and waits for the reviewer', async () => {
    const { server } = setup()
    await expect.element(page.getByLabelText('amount')).toHaveValue('180')
    const stored = server.approvals.get('apr_refund_1042')!
    stored.version = 2
    stored.actions[0]!.args.amount = 150
    await page.getByRole('button', { name: 'Approve' }).click()
    await expect
      .element(page.getByText('This approval changed since you opened it.', { exact: false }).first())
      .toBeVisible()
    await expect.element(page.getByLabelText('amount')).toHaveValue('150')
    expect(posts(server)).toHaveLength(1)
  })

  it('fits a 360px wide screen', async () => {
    await page.viewport(360, 740)
    const { queue } = setup()
    await expect.element(page.getByLabelText('amount')).toBeVisible()
    const card = queue.find('.cs-card').element
    expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth)
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(360)
    const buttons = queue.findAll('.cs-button').map((button) => button.element.getBoundingClientRect())
    for (const rect of buttons) {
      expect(rect.height).toBeGreaterThanOrEqual(36)
      expect(rect.right).toBeLessThanOrEqual(360)
    }
  })
})

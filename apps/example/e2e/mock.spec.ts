import { expect, test } from '@playwright/test'

import { createMockApprovals } from '../src/backend/mock/approvals'

function setup() {
  const approvals = createMockApprovals({
    reviewer: 'sam',
    validate: () => null,
    onDecided: () => {},
    title: () => 'Refund',
  })
  approvals.propose({
    id: 'a1',
    title: 'Refund',
    threadId: 't1',
    action: { kind: 'refund', args: { order_id: '1042', amount: 180 }, editable: ['amount'], schema: null },
  })
  return approvals
}

test.describe('the in-browser client follows the protocol', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'no browser involved, once is enough')

  test('404 for an unknown id', async () => {
    await expect(setup().client.get('nope')).rejects.toMatchObject({ status: 404 })
  })

  test('409 for a stale version', async () => {
    await expect(setup().client.approve('a1', { version: 7 })).rejects.toMatchObject({ status: 409 })
  })

  test('409 for a second decision', async () => {
    const { client } = setup()
    await client.approve('a1', { version: 1 })
    await expect(client.reject('a1', { version: 2 })).rejects.toMatchObject({ status: 409 })
  })

  test('422 for a field that is not editable, leaving the approval untouched', async () => {
    const { client } = setup()
    await expect(client.approve('a1', { version: 1, edits: { 0: { order_id: '9' } } })).rejects.toMatchObject({
      status: 422,
    })
    expect(await client.get('a1')).toMatchObject({ status: 'pending', version: 1 })
  })

  test('an edit keeps the original arguments and is recorded', async () => {
    const approved = await setup().client.approve('a1', { version: 1, edits: { 0: { amount: 120 } } })
    expect(approved).toMatchObject({
      status: 'approved',
      version: 2,
      decided_by: 'sam',
      actions: [{ args: { amount: 120 }, original_args: { amount: 180 } }],
    })
    expect(approved.events.at(-1)?.data).toEqual({ edits: { 0: { amount: { from: 180, to: 120 } } } })
  })
})

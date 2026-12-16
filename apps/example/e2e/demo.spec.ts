import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, test } from '@playwright/test'

const waiting = (page: Page) => page.getByRole('region', { name: 'Waiting for you' })
const decided = (page: Page) => page.getByRole('region', { name: 'Decided' })
const refundStep = (page: Page) => page.locator('[data-tool="refund"]')
const amount = (page: Page) => waiting(page).getByLabel('amount')

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(waiting(page).getByRole('article')).toBeVisible()
})

test('approve with the amount changed to 120', async ({ page }) => {
  await expect(refundStep(page)).toContainText('Paused until a person decides')
  await expect(amount(page)).toHaveValue('180')

  await amount(page).fill('120')
  await waiting(page).getByRole('button', { name: 'Approve with changes' }).click()

  await expect(refundStep(page)).toContainText('A human reviewer changed the arguments before approving')
  await expect(refundStep(page)).toContainText('Refunded 120 € for order 1042')
  await expect(page.getByTestId('reply')).toContainText('set the refund at 120 €')
  await expect(waiting(page)).toContainText('Nothing needs your approval right now')
  await expect(decided(page).locator('.cs-status')).toHaveAttribute('data-status', 'done')
})

test('approve as proposed', async ({ page }) => {
  await waiting(page).getByRole('button', { name: 'Approve', exact: true }).click()

  await expect(page.getByTestId('reply')).toContainText("I've refunded 180 €")
  await expect(refundStep(page)).not.toContainText('changed the arguments')
})

test('an amount above the order total is refused and nothing runs', async ({ page }) => {
  await amount(page).fill('500')
  await waiting(page).getByRole('button', { name: 'Approve with changes' }).click()

  await expect(waiting(page)).toContainText('amount: Input should be less than or equal to 180')
  await expect(refundStep(page)).toContainText('Paused until a person decides')
})

test('reject with a reason the agent reacts to', async ({ page }) => {
  await waiting(page).getByRole('button', { name: 'Reject' }).click()
  await waiting(page)
    .getByRole('textbox', { name: /reason/i })
    .fill('Please ask her for a photo of the sleeve first.')
  await waiting(page)
    .getByRole('button', { name: /reject/i })
    .click()

  await expect(refundStep(page)).toContainText('Not executed. A human reviewer rejected this action.')
  await expect(page.getByTestId('reply')).toContainText('Please ask her for a photo of the sleeve first.')
  await expect(refundStep(page)).not.toContainText('Refunded')
})

test('start over brings the request back', async ({ page }) => {
  await amount(page).fill('120')
  await waiting(page).getByRole('button', { name: 'Approve with changes' }).click()
  await expect(page.getByTestId('reply')).toBeVisible()

  await page.getByRole('button', { name: 'Start over' }).click()

  await expect(page.getByTestId('reply')).toHaveCount(0)
  await expect(decided(page)).toContainText('Decisions appear here')
  await expect(amount(page)).toHaveValue('180')
})

test('the theme toggle switches and is remembered', async ({ page }) => {
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'light')

  await page.getByRole('button', { name: 'Dark theme' }).click()
  await expect(html).toHaveAttribute('data-theme', 'dark')

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('button', { name: 'Light theme' })).toBeVisible()
})

test('links to the repository and the author', async ({ page }) => {
  const links = {
    GitHub: 'https://github.com/jantursky/countersign',
    'Apptiary.com': 'https://apptiary.com/?utm_source=countersign-demo&utm_medium=referral&utm_campaign=footer',
    'JanTursky.com': 'https://jantursky.com/?utm_source=countersign-demo&utm_medium=referral&utm_campaign=footer',
  }
  for (const [name, href] of Object.entries(links)) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
  }
})

test.describe('with a dark system theme', () => {
  test.use({ colorScheme: 'dark' })

  test('starts dark', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  })
})

test.describe('at 360px', () => {
  test.use({ viewport: { width: 360, height: 740 } })

  const overflow = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

  test('nothing scrolls sideways and the approval is one tap away', async ({ page }) => {
    expect(await overflow(page)).toBe(0)

    await page.getByRole('link', { name: '1 refund is waiting for your approval' }).click()
    await expect(waiting(page).getByRole('article')).toBeInViewport()

    await amount(page).fill('120')
    await waiting(page).getByRole('button', { name: 'Approve with changes' }).click()
    await expect(page.getByTestId('reply')).toContainText('120 €')
    await decided(page).getByText('History').click()
    expect(await overflow(page)).toBe(0)
  })
})

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`axe, ${colorScheme}`, () => {
    test.use({ colorScheme })

    const violations = async (page: Page) => (await new AxeBuilder({ page }).analyze()).violations

    test('while waiting, while rejecting and when finished', async ({ page }) => {
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      expect(await violations(page)).toEqual([])

      await waiting(page).getByRole('button', { name: 'Reject' }).click()
      expect(await violations(page)).toEqual([])
      await waiting(page).getByRole('button', { name: 'Cancel' }).click()

      await amount(page).fill('120')
      await waiting(page).getByRole('button', { name: 'Approve with changes' }).click()
      await expect(page.getByTestId('reply')).toBeVisible()
      await expect(decided(page).locator('.cs-status')).toHaveAttribute('data-status', 'done')
      expect(await violations(page)).toEqual([])
    })
  })
}

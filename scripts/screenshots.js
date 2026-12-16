// Builds the demo and captures the README screenshots and the walkthrough GIF. Needs ffmpeg.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from 'playwright'
import sharp from 'sharp'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const assets = join(root, '.github/assets')
const port = 4317
const url = `http://localhost:${port}`
const viewport = { width: 1280, height: 800 }

execFileSync('bun', ['run', 'build'], { cwd: root, stdio: 'inherit' })
const server = spawn(
  join(root, 'apps/example/node_modules/.bin/vite'),
  ['preview', '--port', String(port), '--strictPort'],
  { cwd: join(root, 'apps/example'), stdio: 'ignore' },
)

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      return
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`demo did not start on ${url}`)
}

const approveButton = (page) => page.getByRole('button', { name: /^Approve/ })

async function open(context) {
  const page = await context.newPage()
  await page.goto(url)
  await approveButton(page).waitFor()
  // eslint-disable-next-line no-undef -- runs in the page
  await page.evaluate(() => document.fonts.ready)
  return page
}

async function editTo120(page, delay = 0) {
  const amount = page.getByRole('textbox', { name: /amount/i })
  await amount.click()
  await amount.press('ControlOrMeta+A')
  await amount.press('Backspace')
  await amount.pressSequentially('120', { delay })
}

async function save(page, name) {
  await page.waitForTimeout(500)
  await sharp(await page.screenshot())
    .png({ palette: true, quality: 90, effort: 9 })
    .toFile(join(assets, `${name}.png`))
}

async function screenshots(browser) {
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 2,
      colorScheme,
      reducedMotion: 'reduce',
    })
    const page = await open(context)
    await editTo120(page)
    await save(page, `review-${colorScheme}`)
    await approveButton(page).click()
    await page
      .getByText(/Refunded 120/)
      .first()
      .waitFor()
    await page.waitForTimeout(3500)
    await save(page, `resumed-${colorScheme}`)
    await context.close()
  }
}

async function walkthrough(browser) {
  const dir = mkdtempSync(join(tmpdir(), 'countersign-gif-'))
  try {
    const context = await browser.newContext({
      viewport,
      colorScheme: 'light',
      recordVideo: { dir, size: viewport },
    })
    const page = await open(context)
    await page.waitForTimeout(2200)
    await editTo120(page, 260)
    await page.waitForTimeout(1400)
    await approveButton(page).click()
    await page
      .getByText(/Refunded 120/)
      .first()
      .waitFor()
    await page.waitForTimeout(4500)
    await context.close()
    const video = join(dir, readdirSync(dir)[0])
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-i',
      video,
      '-filter_complex',
      'fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
      join(assets, 'walkthrough.gif'),
    ])
  } finally {
    rmSync(dir, { recursive: true })
  }
}

const browser = await chromium.launch()
try {
  await waitForServer()
  await screenshots(browser)
  await walkthrough(browser)
} finally {
  await browser.close()
  server.kill()
}

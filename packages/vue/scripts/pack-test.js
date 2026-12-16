// Installs the packed tarball into an empty project, the way a consumer gets it from npm,
// then uses the client and renders a card from it in plain Node. Run after `bun run build`.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const packageDir = resolve(import.meta.dirname, '..')
const fixture = resolve(packageDir, '../../protocol/fixtures/Approval.pending.json')
const dir = mkdtempSync(join(tmpdir(), 'vue-countersign-pack-'))
// npm and npx are .cmd files on Windows, which only a shell can start.
const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe', shell: process.platform === 'win32' })

try {
  const [packed] = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', dir], packageDir))
  const files = packed.files.map((file) => file.path).sort()
  const allowed = /^(dist\/index\.(js|js\.map|d\.ts)|dist\/style\.css|README\.md|CHANGELOG\.md|LICENSE|package\.json)$/
  const unexpected = files.filter((file) => !allowed.test(file))
  if (unexpected.length > 0) throw new Error(`Unexpected files in the tarball: ${unexpected.join(', ')}`)
  for (const required of ['dist/index.js', 'dist/index.d.ts', 'dist/style.css', 'LICENSE'])
    if (!files.includes(required)) throw new Error(`${required} is missing from the tarball`)
  console.log(`tarball: ${packed.filename}, ${files.length} files, ${(packed.size / 1024).toFixed(1)} kB`)

  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: 'module' }))
  writeFileSync(join(dir, 'approval.json'), readFileSync(fixture))
  run('npm', ['install', '--no-audit', '--no-fund', '--loglevel=error', `./${packed.filename}`, 'vue@^3.5.0'], dir)

  writeFileSync(
    join(dir, 'consumer.js'),
    `import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { ApprovalCard, ApprovalQueue, ArgumentDiff, AuditTrail, createApprovalsClient, CountersignRequestError, useApprovals } from 'vue-countersign'

if (![ApprovalQueue, ArgumentDiff, AuditTrail, useApprovals].every(Boolean)) throw new Error('Missing exports')

const approval = JSON.parse(readFileSync('approval.json', 'utf8'))
const fetch = async (url) =>
  url === '/approvals?status=pending'
    ? Response.json({ items: [approval] })
    : Response.json({ detail: 'Already decided.' }, { status: 409 })
const client = createApprovalsClient({ endpoint: '/approvals', fetch })
const [first] = await client.list({ status: ['pending'] })
if (first.id !== approval.id) throw new Error('The client read the wrong list')
const error = await client.approve(first.id, { version: 1 }).catch((cause) => cause)
if (!(error instanceof CountersignRequestError) || error.status !== 409) throw new Error('No CountersignRequestError')
console.log('the client works')

const html = await renderToString(createSSRApp({ render: () => h(ApprovalCard, { approval: { ...first, title: '<b>Refund</b>' } }) }))
if (!html.includes('&lt;b&gt;Refund&lt;/b&gt;') || !html.includes('Approve')) throw new Error('The card did not render as text')
console.log('rendered a card on the server')

const css = readFileSync(fileURLToPath(import.meta.resolve('vue-countersign/style.css')), 'utf8')
if (!css.includes('--cs-accent')) throw new Error('style.css has no --cs-* variables')
console.log('vue-countersign/style.css resolves')
`,
  )
  console.log(run('node', ['consumer.js'], dir).trim())

  // CommonJS consumers load the ESM build through Node's require(esm).
  writeFileSync(
    join(dir, 'consumer.cjs'),
    `const { createApprovalsClient, ApprovalCard } = require('vue-countersign')
if (typeof createApprovalsClient !== 'function' || !ApprovalCard) throw new Error('require() returned no exports')
console.log('require() works')
`,
  )
  console.log(run('node', ['consumer.cjs'], dir).trim())
} finally {
  rmSync(dir, { recursive: true, force: true })
}

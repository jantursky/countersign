// Keeps fenced code in the READMEs identical to files that are run or type-checked.
// A block is managed when `<!-- sample: path/from/repo/root -->` stands above its opening fence.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const documents = ['README.md', 'packages/python/README.md', 'packages/vue/README.md']
const marker = /<!-- sample: (\S+) -->/g
// The body may be empty, and the closing fence must stand alone on its line.
const block = /<!-- sample: (\S+) -->\n\n?(`{3,})(\w*)\n(?:[\s\S]*?\n)??\2(?=\n|$)/g
const check = process.argv.includes('--check')

const problems = []
for (const document of documents) {
  const path = join(root, document)
  const before = readFileSync(path, 'utf8')
  let managed = 0
  const after = before.replace(block, (_, file, fence, language) => {
    managed++
    const code = readFileSync(join(root, file), 'utf8').trimEnd()
    return `<!-- sample: ${file} -->\n\n${fence}${language}\n${code}\n${fence}`
  })
  const markers = before.match(marker)?.length ?? 0
  if (markers === 0 || managed !== markers) {
    problems.push(`${document}: ${markers} sample markers, ${managed} followed by a code block`)
  } else if (after !== before) {
    if (check) problems.push(`${document}: out of date, run bun run sync:samples`)
    else writeFileSync(path, after)
  }
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}

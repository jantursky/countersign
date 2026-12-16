import { highlight } from './highlight'

import agent from '../server/agent.py?raw'
import app from '../server/app.py?raw'
import client from './backend/http.ts?raw'
import pane from './components/ApprovalsPane.vue?raw'

/** The lines of a source file between `[wiring]` and `[/wiring]` comments. */
function wiring(source: string): string {
  const regions = source.matchAll(/^.*\[wiring\].*\n([\s\S]*?)^.*\[\/wiring\].*$/gm)
  return [...regions].map((match) => dedent(match[1] ?? '')).join('\n\n')
}

function dedent(code: string): string {
  const lines = code.trimEnd().split('\n')
  const indents = lines.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length)
  const indent = Math.min(...indents)
  return lines.map((line) => line.slice(indent)).join('\n')
}

export const snippets = [
  { file: 'server/agent.py', html: highlight(wiring(agent), 'python') },
  { file: 'server/app.py', html: highlight(wiring(app), 'python') },
  { file: 'Vue', html: `${highlight(wiring(client), 'typescript')}\n\n${highlight(wiring(pane), 'xml')}` },
]

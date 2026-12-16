import hljs from 'highlight.js/lib/core'
import python from 'highlight.js/lib/languages/python'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'

hljs.registerLanguage('python', python)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('xml', xml)

export type Language = 'python' | 'typescript' | 'xml'

/** Returns HTML with `hljs-*` spans. highlight.js escapes the code itself. */
export function highlight(code: string, language: Language): string {
  return hljs.highlight(code, { language }).value
}

import { readFileSync } from 'node:fs'

import { defineConfig } from 'blume'

// Both packages are released together under one version.
const pkg = JSON.parse(readFileSync(new URL('../../packages/vue/package.json', import.meta.url), 'utf8')) as {
  version: string
}

export default defineConfig({
  title: 'countersign',
  description:
    'Human approvals for LangGraph agents: a Python package that pauses risky tool calls, and Vue 3 components for the reviewer.',
  logo: { image: { light: '/logo.svg', dark: '/icon-dark.svg', alt: '' } },
  github: {
    owner: 'jantursky',
    repo: 'countersign',
    dir: 'apps/docs',
  },
  navigation: {
    actions: [
      { href: 'https://countersign-langgraph-demo.vercel.app', label: 'Demo' },
      { href: 'https://pypi.org/project/langgraph-countersign/', label: 'PyPI' },
      { href: 'https://www.npmjs.com/package/vue-countersign', label: 'npm' },
    ],
  },
  content: {
    root: 'docs',
  },
  theme: {
    // --cs-accent from design/tokens.css
    accent: { light: '#2f6499', dark: '#6ea8dc' },
    mode: 'system',
  },
  variables: {
    version: pkg.version,
  },
  agents: {
    llmsTxt: {
      details:
        'Use countersign when a LangGraph agent must wait for a person to approve, edit or reject a tool call. Install the backend with `pip install langgraph-countersign` (import `langgraph_countersign`) and the Vue 3 reviewer components with `npm install vue-countersign`.',
    },
  },
})

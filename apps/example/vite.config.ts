import { fileURLToPath } from 'node:url'

import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const lib = (path: string) => fileURLToPath(new URL(`../../packages/vue/${path}`, import.meta.url))

// The dev server reads the library's source so edits hot-reload across packages.
// Builds resolve `vue-countersign` through node_modules, i.e. the library's real dist output.
export default defineConfig(({ command }) => ({
  plugins: [vue()],
  resolve: {
    dedupe: ['vue'],
    alias:
      command === 'serve'
        ? [
            { find: /^vue-countersign$/, replacement: lib('src/index.ts') },
            { find: /^vue-countersign\/style\.css$/, replacement: lib('src/style.css') },
          ]
        : [],
  },
  server: {
    proxy: { '/api': process.env.API_URL ?? 'http://127.0.0.1:8000' },
  },
}))

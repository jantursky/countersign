import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.ts'],
    exclude: ['test/browser/**'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,vue}'],
      // Re-exports and generated declarations only.
      exclude: ['src/index.ts', 'src/types.ts', 'src/generated/**'],
      reporter: ['text-summary', 'text', 'html', 'lcov'],
      thresholds: { statements: 92, branches: 85, functions: 92, lines: 92 },
    },
  },
})

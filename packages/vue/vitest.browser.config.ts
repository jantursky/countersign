import vue from '@vitejs/plugin-vue'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'

// The unit suite runs in happy-dom. These tests drive the components the way a reviewer does,
// with real focus, keyboard and layout, against the real client over a fetch that plays the router.
export default defineConfig({
  plugins: [vue()],
  test: {
    include: ['test/browser/**/*.test.ts'],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }, { browser: 'firefox' }, { browser: 'webkit' }],
    },
  },
})

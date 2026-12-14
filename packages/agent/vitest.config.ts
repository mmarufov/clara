import { defineConfig } from 'vitest/config'
import { workflow } from '@workflow/vitest'

export default defineConfig({
  plugins: [workflow({ rootDir: 'node_modules/.cache/clara-agent' })],
  test: { testTimeout: 30_000 },
})

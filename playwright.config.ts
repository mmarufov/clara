import { defineConfig, devices } from '@playwright/test'
const baseURL = process.env.CLARA_BASE_URL || 'http://localhost:3572'
export default defineConfig({
  testDir: './tests',
  use: { baseURL, trace: 'retain-on-failure' },
  webServer: process.env.CLARA_BASE_URL
    ? undefined
    : {
        command: 'pnpm dev --port 3572',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120000,
      },
  workers: 3,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'phone', use: { ...devices['iPhone 13'] } },
  ],
})

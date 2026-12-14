import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', outputDir: 'browser-test-results', fullyParallel: false, workers: 1, timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { baseURL: 'http://127.0.0.1:4400/open-tax/', trace: 'retain-on-failure' },
  projects: [{ name: 'private-chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: { command: 'npm run preview:web', url: 'http://127.0.0.1:4400/open-tax/', reuseExistingServer: false },
});

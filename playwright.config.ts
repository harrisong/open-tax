import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', fullyParallel: false, workers: 1, timeout: 40_000,
  use: { baseURL: 'http://127.0.0.1:4399', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm start', url: 'http://127.0.0.1:4399/api/health', reuseExistingServer: false,
    env: { PORT: '4399', OPENTAX_DATA_DIR: '/tmp/opencode/opentax-e2e' },
  },
});

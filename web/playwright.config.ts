import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT || 18089);
const dbPath = process.env.E2E_DB_PATH || `/tmp/ledger-e2e-${process.pid}.db`;
const password = process.env.E2E_PASSWORD || 'e2e-test-pass';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    launchOptions: {
      args: [
        '--disable-dev-shm-usage',
        '--js-flags=--max-old-space-size=512',
      ],
    },
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: `LEDGER_PORT=${port} LEDGER_DB_PATH=${dbPath} LEDGER_ADMIN_PASSWORD=${password} ../bin/ledger`,
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});

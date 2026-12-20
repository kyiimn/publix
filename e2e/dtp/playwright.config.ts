import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.DTP_E2E_UI_URL ?? 'http://localhost:5273',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});

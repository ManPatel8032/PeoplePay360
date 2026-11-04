import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  workers: 1,
  outputDir: 'artifacts/browser-tests',
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4183',
    viewport: { width: 1600, height: 1000 },
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run build && node backend/test/preview.mjs',
    url: 'http://127.0.0.1:4183/api/health',
    env: { PREVIEW_PORT: '4183', SEED_DATE: '2026-11-04' },
    timeout: 120_000,
    reuseExistingServer: false,
  },
});

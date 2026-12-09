// e2e tier (SPEC §8.2): Playwright _electron against the built app in test mode (§3.4).
// Fewer than 10 tests per file, suite under 5 minutes, no waitForTimeout (wait with expect.poll on hook state or
// log events), one retry with trace on CI.
import { defineConfig } from '@playwright/test';

const ci = process.env['CI'] === 'true';

export default defineConfig({
  testDir: '.',
  testMatch: ['e2e/**/*.e2e.ts', 'packages/*/src/**/*.e2e.ts'],
  testIgnore: ['**/node_modules/**', '**/dist/**', '**/release/**'],
  forbidOnly: true,
  retries: ci ? 1 : 0,
  workers: ci ? 2 : 3,
  timeout: 60_000,
  globalTimeout: 5 * 60_000,
  expect: { timeout: 10_000 },
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: ci ? 'on-first-retry' : 'off' },
  outputDir: 'test-results',
});

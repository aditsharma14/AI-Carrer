// @ts-check
const { defineConfig, devices } = require('@playwright/test');

// The stack (docker compose: web on 8080, API on 4000, mongo, redis, worker) is started by the caller, not by this config, so the same
// specs run against a developer's compose stack and in CI. AI is the stub provider: no key, no network, canned answers.
module.exports = defineConfig({
  testDir: './tests',
  // One stack, one database: specs create their own uniquely named users but share the queue and the worker, so run them one at a time.
  workers: 1,
  fullyParallel: false,
  retries: 1, // at most one retry
  timeout: 90_000, // a test includes a queued parse and a queued match
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  outputDir: 'test-results',
  use: {
    baseURL: process.env.E2E_WEB_URL || 'http://localhost:8080',
    trace: 'retain-on-failure', // a trace (DOM snapshots, network, console) for every failed attempt, uploaded by CI
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});

// @ts-check
const { defineConfig, devices } = require('@playwright/test');

// Browser checks of the built frontend (layout at phone, tablet and desktop widths, axe in light and dark, keyboard journeys).
// They run against `vite preview` of the production build with the API answered by the test itself (browser/support.js), so they need no
// database or docker stack and cannot be made flaky by the backend. Run `npm run build` in frontend/ first.
module.exports = defineConfig({
  testDir: './browser',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-browser' }]] : [['list']],
  outputDir: 'test-results-browser',
  // BROWSER_BASE_URL points at a server that is already running (the visual baselines are made in the Playwright docker image, which
  // reaches the host's preview server); without it the config starts `vite preview` itself.
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}', // one set of baselines, made on Linux like CI
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled' } },
  use: { baseURL: process.env.BROWSER_BASE_URL || 'http://localhost:4173', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: process.env.BROWSER_BASE_URL
    ? undefined
    : {
        command: 'npm --prefix ../frontend run preview -- --port 4173 --strictPort',
        url: 'http://localhost:4173',
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
      },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // The Back button is where the browsers differ most (how many entries a replace leaves, when popstate fires), so the unsaved-changes guard runs in Firefox too.
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: /backGuard\.spec\.js/ },
  ],
});

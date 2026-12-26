import { defineConfig, configDefaults } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
    // Integration tests need real MongoDB and Redis and run through their own
    // config (vitest.integration.config.mjs, `npm run test:integration`), so
    // the fast unit run never needs a database.
    exclude: [...configDefaults.exclude, 'test/integration/**'],
    setupFiles: ['test/setup.js'],
    // `npm run test:coverage`. The unit run only: the integration tests need MongoDB and Redis and have their own config, so the
    // numbers measure what the fast suite exercises, not everything CI exercises.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      // The gate: just below the numbers measured on 2026-12-26 (statements 80.95, branches 77.89, functions 69.44, lines 81.89; docs/measurements/backend-unit-coverage-2026-12-26.json; CI measured 80.26, 77.16, 68.87, 81.26 before the last test was added, run 51955694427).
      // It fails the run if coverage falls; raise it when the numbers rise, never lower it to make a change pass.
      thresholds: { statements: 80, branches: 77, functions: 69, lines: 81 },
    },
  },
});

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
      // The gate: just below the numbers measured on 2026-12-21 (statements 75.46, branches 74.49, functions 63.51, lines 76.10; docs/measurements/backend-unit-coverage-2026-12-21.json).
      // It fails the run if coverage falls; raise it when the numbers rise, never lower it to make a change pass.
      thresholds: { statements: 75, branches: 74, functions: 63, lines: 76 },
    },
  },
});

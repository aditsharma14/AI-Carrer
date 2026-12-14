import { defineConfig } from 'vitest/config';

// For Stryker only (stryker.integration.config.json): the real-database tests that exercise the Mongo-backed
// compare-and-set repositories (agent approval claim, job claim), not the whole integration suite.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/integration/concurrency.test.js', 'test/integration/repositoryTransitions.test.js'],
    setupFiles: ['test/integration/setup.js'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

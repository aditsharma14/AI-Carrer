import { defineConfig } from 'vitest/config';

// The one integration test that shuts the Redis server down (OPS-01). It must run
// alone, after every other integration file, and only against a disposable Redis:
// see test/integration/redisDown.test.js. Everything else matches the main config.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/integration/redisDown.test.js'],
    setupFiles: ['test/integration/setup.js'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Redis is gone by the end; do not wait on connections that can never close.
    teardownTimeout: 10_000,
  },
});

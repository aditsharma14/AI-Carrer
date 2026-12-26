import { defineConfig } from 'vitest/config';

// For Stryker only (stryker.auth.config.json): the fast tests that decide how sign-in attempts and failures are counted, how a client that
// leaves is handled and what a session lookup caches. No database. Not the whole unit suite: every mutant runs the tests that cover it.
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'test/signInGuard.unit.test.js',
      'test/failureLimit.unit.test.js',
      'test/clientLeaves.unit.test.js',
      'test/redisRateLimitStore.test.js',
      'test/rateLimitTier.test.js',
      'test/rateLimitEnv.test.js',
      'test/signInFlood.test.js',
      'test/passwordHash.test.js',
      'test/unconfirmedLogin.unit.test.js',
      'test/sessionCache.unit.test.js',
      'test/authSurvivors.unit.test.js',
    ],
    setupFiles: ['test/setup.js'],
    testTimeout: 30_000,
  },
});

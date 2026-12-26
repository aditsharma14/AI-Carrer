import { defineConfig } from 'vitest/config';

// For Stryker only (stryker.authdb.config.json): the real-database tests of sessions, the sign-in counters, sign-up, invitation and removal.
// Not the whole integration suite: every mutant runs the tests that cover it. Separate from the unit group because the integration setup
// lifts the sign-in limits (a test file signs in more often than the limits allow) and the unit tests need the real defaults.
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      // no database needed: they run first and kill most mutants in a few milliseconds each
      'test/identityTeam.unit.test.js',
      'test/orgInvite.unit.test.js',
      'test/identityService.unit.test.js',
      'test/sessionCache.unit.test.js',
      'test/authSurvivors.unit.test.js',
      'test/inviteWithdrawal.unit.test.js',
      'test/unconfirmedLogin.unit.test.js',
      'test/signInGuard.unit.test.js',
      'test/integration/signInGuardRedis.test.js',
      'test/integration/authLimits.test.js',
      'test/integration/floodHonestSignIns.test.js',
      'test/integration/publicRouteLimits.test.js',
      'test/integration/rateLimitShared.test.js',
      'test/integration/sessions.test.js',
      'test/integration/unconfirmedSignIn.test.js',
      'test/integration/signupKnownAddress.test.js',
      'test/integration/invites.test.js',
      'test/integration/inviterLosesManage.test.js',
      'test/integration/inviteAfterVerification.test.js',
      'test/integration/teamRemoval.test.js',
    ],
    setupFiles: ['test/integration/setup.js'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

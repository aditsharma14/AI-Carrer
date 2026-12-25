import { defineConfig } from 'vitest/config';

// For Stryker only (stryker.identity.config.json): the real-database tests that decide what happens to a credential (sessions, account
// links, the credential version, the email change). Not the whole integration suite: every mutant runs all of these.
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      // no database needed: they run first and kill most mutants in a few milliseconds each
      'test/identityMutants.unit.test.js',
      'test/emailChange.unit.test.js',
      'test/credentialVersion.unit.test.js',
      'test/integration/credentialVersion.test.js',
      'test/integration/accountLinks.test.js',
      'test/integration/credentialTable.test.js',
      'test/integration/emailChange.test.js',
      'test/integration/sessions.test.js',
    ],
    setupFiles: ['test/integration/setup.js'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

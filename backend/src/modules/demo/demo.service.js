const bcrypt = require('../identity/passwordHash');
const env = require('../../config/env');
const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const logger = require('../../config/logger');
const { DEMO_ACCOUNTS, DEMO_JOBS } = require('./demoData');

// The public demo (DEMO_MODE): seeded accounts, one-click sign-in, and a nightly reset. Dependencies are passed in so the logic is tested
// against fakes; the real ones are wired at the bottom. Nothing here ever returns, logs or stores the demo password or a password hash.
//
// Reset does not invent a new way to delete data: it calls the same account-erasure path a real user's "delete my account" uses
// (accountData.service.deleteAccount), which removes the person's resumes, versions, vectors, uploaded resume files, AI jobs, sessions and
// every organization they alone belonged to. The demo password (from the environment) is the re-authentication that path asks for.
const BCRYPT_COST = 10; // a fixed, public demo password: cost 10 keeps the nightly reset quick without weakening anything real

const byKey = (/** @type {any} */ key) => (typeof key === 'string' && Object.hasOwn(Object.fromEntries(DEMO_ACCOUNTS.map((a) => [a.key, a])), key) ? DEMO_ACCOUNTS.find((a) => a.key === key) : undefined);

/**
 * @param {any} deps
 */
function createDemoService(deps) {
  const isEnabled = () => Boolean(deps.config().enabled);
  const requireEnabled = () => { if (!isEnabled()) throw ApiError.notFound('Route'); };

  // What the sign-in buttons need: no email, no hash, no password.
  const listAccounts = () => DEMO_ACCOUNTS.map(({ key, label, role, description }) => ({ key, label, role, description }));

  async function seed() {
    requireEnabled();
    const { password } = deps.config();
    let seeded = 0;
    for (const account of DEMO_ACCOUNTS) {
      if (await deps.users.findByEmail(account.email)) continue;
      const passwordHash = await deps.hash(password);
      await deps.transaction.run(async (/** @type {any} */ session) => {
        const user = await deps.users.create({ name: account.name, email: account.email, passwordHash, emailVerifiedAt: new Date() }, { session });
        const organization = await deps.organizations.create({ name: account.organizationName }, { session });
        await deps.memberships.create({ orgId: organization._id, userId: user._id, role: account.role }, { session });
        if (account.role === 'org_admin') {
          for (const job of DEMO_JOBS) await deps.jobs.createJob(organization._id, user._id, job);
        }
      });
      seeded += 1;
    }
    return seeded;
  }

  async function reset() {
    requireEnabled();
    const { password } = deps.config();
    let erased = 0;
    for (const account of DEMO_ACCOUNTS) {
      const user = await deps.users.findByEmail(account.email);
      if (!user) continue;
      await deps.erase.deleteAccount(user._id, password);
      erased += 1;
    }
    const seeded = await seed();
    logger.info('demo.reset', { erased, seeded });
    return { erased, seeded };
  }

  /**
   * @param {any} key
   * @param {{ deviceLabel?: string }} context
   */
  async function loginAs(key, context = {}) {
    requireEnabled();
    const account = byKey(key);
    if (!account) throw ApiError.notFound('Demo account');
    const user = await deps.users.findByEmail(account.email);
    if (!user) throw ApiError.serviceUnavailable('The demo has not been seeded yet. Run the demo reset.');
    const tokens = await deps.sessions.start(user, context);
    await deps.audit.record(null, user._id, 'demo.login', { targetType: 'User', targetId: user._id, metadata: { account: account.key } });
    return { user: deps.sessions.toPublic(user), ...tokens };
  }

  return { isEnabled, listAccounts, seed, reset, loginAs };
}

// The real wiring, created on first use so requiring this file in tests does not load the database models.
/** @type {ReturnType<typeof createDemoService> | undefined} */
let real;
function realService() {
  if (!real) {
    const tokens = require('../identity/identityTokens'); // called through the module object, so a test can replace one function
    real = createDemoService({
      config: () => env.demo,
      hash: (/** @type {string} */ p) => bcrypt.hash(p, BCRYPT_COST),
      users: require('../identity/user.repository'),
      organizations: require('../identity/organization.repository'),
      memberships: require('../identity/membership.repository'),
      jobs: require('../jobs/job.repository'),
      erase: require('../identity/accountData.service'),
      sessions: { start: (/** @type {any} */ user, /** @type {any} */ context) => tokens.startSession(user, context), toPublic: (/** @type {any} */ user) => tokens.toPublicUser(user) },
      audit: require('../audit/audit.service'),
      transaction,
    });
  }
  return real;
}

module.exports = {
  createDemoService,
  isEnabled: () => env.demo.enabled,
  listAccounts: () => realService().listAccounts(),
  seed: () => realService().seed(),
  reset: () => realService().reset(),
  loginAs: (/** @type {any} */ key, /** @type {any} */ context) => realService().loginAs(key, context),
};

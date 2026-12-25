import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

// What 100 honest people on ONE address experience on every public route, at the default limits, on the real routes and real Redis.
// The scenarios are named by backend/public-route-limits.json: a row with no scenario here fails, and a scenario with no row fails.
process.env.RATE_LIMIT_STORE = 'redis';
process.env.TRUST_PROXY = '1';
for (const name of ['AUTH', 'LOGIN', 'SIGNUP', 'SIGNUP_FAILED', 'MALFORMED', 'FORGOT', 'LINK', 'DEMO', 'REFRESH', 'REFRESH_IP', 'ACCOUNT', 'ACCOUNT_IP', 'IP']) {
  process.env[`RATE_LIMIT_${name}_MAX`] = '';
}

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg } = require('./support/factories');
const table = require('../../public-route-limits.json');

const PEOPLE = 100;
const run = crypto.randomUUID().slice(0, 8);
const ADDRESS = `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;
const NEW_PASSWORD = 'A-brand-new-password-9!';

// Nothing here depends on the AI service, so it runs in the first pass of CI only (the passes with the AI service flags on repeat the same suite;
// three copies of a test that takes minutes would push the job past its time limit).
const describeOnce = describe.skipIf(Boolean(process.env.AI_SERVICE_URL));

describeOnce(`${PEOPLE} honest people on one address, on every public route`, () => {
  let harness;
  let tokens;
  let env;
  const ctx = { people: [], cookies: [] };
  beforeAll(async () => {
    harness = await startHarness();
    tokens = require('../../src/modules/identity/accountToken.service');
    env = require('../../src/config/env');
    await harness.reset();
    env.demo.password = 'integration-demo-pass-1';
    for (let i = 0; i < PEOPLE; i += 1) ctx.people.push(await createUser(harness.mongoose, { email: `p${i}-${run}@example.test` }));
  }, 120_000);
  afterAll(async () => {
    env.demo.enabled = false;
    env.demo.password = '';
    await harness.stop();
  });

  const post = (path, body) => harness.request('POST', path, { body, headers: { 'x-forwarded-for': ADDRESS, 'x-requested-with': 'XMLHttpRequest', ...(post.cookie ? { cookie: post.cookie } : {}) } });
  const statusesOf = async (items, fn) => {
    const out = [];
    for (const item of items) out.push((await fn(item)).status);
    return out;
  };
  const allBe = (statuses, expected) => expect(statuses.filter((s) => s !== expected)).toEqual([]);

  const scenarios = {
    signup: async () =>
      allBe(await statusesOf(Array.from({ length: PEOPLE }), () => post('/auth/signup', { name: 'Student', email: `s${seq()}-${run}@example.test`, password: 'a-long-enough-password', organizationName: `Class ${seq()}`, role: 'seeker' })), 201),
    login: async () => {
      for (const p of ctx.people) {
        const res = await post('/auth/login', { email: p.email, password: p.password });
        expect(res.status).toBe(200);
        ctx.cookies.push(/refreshToken=([^;]+)/.exec(res.cookies.join(';'))[1]);
      }
    },
    refresh: async () => {
      const statuses = [];
      for (let round = 0; round < 3; round += 1) {
        for (let i = 0; i < ctx.cookies.length; i += 1) {
          post.cookie = `refreshToken=${ctx.cookies[i]}`;
          const res = await post('/auth/refresh', {});
          statuses.push(res.status);
          ctx.cookies[i] = /refreshToken=([^;]+)/.exec(res.cookies.join(';'))?.[1] || ctx.cookies[i];
        }
      }
      post.cookie = undefined;
      allBe(statuses, 200);
    },
    forgot: async () => allBe(await statusesOf(ctx.people, (p) => post('/auth/forgot-password', { email: p.email })), 202),
    reset: async () => {
      const done = [];
      for (const p of ctx.people) {
        const token = await tokens.issue({ userId: p.id, purpose: 'reset_password', credentialVersion: 0 });
        done.push((await post('/auth/reset-password', { token, password: NEW_PASSWORD })).status);
      }
      allBe(done, 200);
      // and each can sign in at once from the same address
      for (const p of ctx.people.slice(0, 5)) expect((await post('/auth/login', { email: p.email, password: NEW_PASSWORD })).status).toBe(200);
    },
    verify: async () => {
      const done = [];
      for (const p of ctx.people) {
        const token = await tokens.issue({ userId: p.id, purpose: 'verify_email', email: p.email });
        done.push((await post('/auth/verify-email', { token })).status);
      }
      allBe(done, 200);
    },
    confirmEmail: async () => {
      const done = [];
      for (const p of ctx.people) {
        const row = await harness.mongoose.connection.collection('users').findOne({ _id: p.id });
        const credentialVersion = require('../../src/modules/identity/credentials').versionOf(row); // earlier scenarios reset the passwords
        const token = await tokens.issue({ userId: p.id, purpose: 'change_email', email: `new-${p.email}`, credentialVersion });
        done.push((await post('/auth/confirm-email-change', { token })).status);
      }
      allBe(done, 200);
    },
    invitation: async () => {
      const { organization, user } = await createUserWithOrg(harness.mongoose, { role: 'org_admin' }).then((r) => ({ organization: r.organization, user: r.user }));
      const invites = harness.mongoose.model('OrgInvite').collection;
      const done = [];
      for (let i = 0; i < PEOPLE; i += 1) {
        const secret = crypto.randomBytes(32).toString('base64url');
        const now = new Date();
        const { insertedId } = await invites.insertOne({ orgId: organization.id, email: `invited${i}-${run}@example.test`, role: 'recruiter', invitedBy: user.id, status: 'pending', tokenHash: crypto.createHash('sha256').update(secret).digest('hex'), expiresAt: new Date(Date.now() + 86400000), createdAt: now, updatedAt: now });
        done.push((await post('/auth/invitation', { inviteToken: `${insertedId}.${secret}` })).status);
      }
      allBe(done, 200);
    },
    demoAccounts: async () => {
      env.demo.enabled = true;
      allBe(await statusesOf(Array.from({ length: PEOPLE }), () => harness.request('GET', '/demo/accounts', { headers: { 'x-forwarded-for': ADDRESS } })), 200);
    },
    demoLogin: async () => {
      env.demo.enabled = true;
      await require('../../src/modules/demo/demo.service').seed();
      allBe(await statusesOf(Array.from({ length: PEOPLE }), () => post('/demo/login', { account: 'seeker' })), 200);
    },
  };
  let counter = 0;
  const seq = () => ++counter;

  it('the table and the scenarios name the same routes', () => {
    expect(Object.keys(scenarios).sort()).toEqual(table.routes.map((r) => r.honest).sort());
  });

  // in the table's order: refresh needs the sessions the login scenario made, and reset ends them
  for (const row of table.routes) {
    it(`${row.route}: ${row.experience.split(':')[0]}`, async () => {
      await scenarios[row.honest]();
    }, 240_000);
  }
});

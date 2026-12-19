import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');

// DEMO_MODE against a real database: seed, one-click sign-in, the guard, the nightly reset (which must erase through real account erasure,
// resume files included), and tenant isolation of the seeded recruiter. Runs in CI with MongoDB and Redis (`npm run test:integration`).
describe('public demo (DEMO_MODE)', () => {
  let harness;
  let env;
  let demo;
  beforeAll(async () => {
    harness = await startHarness();
    env = require('../../src/config/env');
    demo = require('../../src/modules/demo/demo.service');
  });
  afterAll(async () => { await harness.stop(); });
  beforeEach(async () => {
    await harness.reset();
    env.demo.enabled = true;
    env.demo.password = 'integration-demo-pass-1';
  });
  afterEach(() => { env.demo.enabled = false; env.demo.password = ''; });

  const signInAs = async (account) => {
    const res = await harness.request('POST', '/demo/login', { body: { account } });
    expect(res.status).toBe(200);
    return res.body.accessToken;
  };

  it('seeds the recruiter with open jobs and the seeker with an empty workspace, twice with the same result', async () => {
    expect(await demo.seed()).toBe(2);
    expect(await demo.seed()).toBe(0);
    const token = await signInAs('recruiter');
    const memberships = await harness.request('GET', '/organizations/my-memberships', { token });
    expect(memberships.status).toBe(200);
    const orgId = memberships.body[0].orgId;
    const jobs = await harness.request('GET', '/jobs', { token, orgId });
    expect(jobs.status).toBe(200);
    expect(jobs.body.items.length).toBeGreaterThanOrEqual(4);
  });

  it('GET /demo/accounts lists both buttons; POST /demo/login signs in with no password and sets the refresh cookie', async () => {
    await demo.seed();
    const list = await harness.request('GET', '/demo/accounts');
    expect(list.status).toBe(200);
    expect(list.body.accounts.map((a) => a.key)).toEqual(['recruiter', 'seeker']);
    const login = await harness.request('POST', '/demo/login', { body: { account: 'seeker' } });
    expect(login.status).toBe(200);
    expect(login.cookies.join(';')).toMatch(/refreshToken=/);
    const me = await harness.request('GET', '/auth/me', { token: login.body.accessToken });
    expect(me.status).toBe(200);
  });

  it('the guard refuses deleting the account, changing the password and inviting people', async () => {
    await demo.seed();
    const token = await signInAs('recruiter');
    for (const [method, path, body] of [['DELETE', '/users/me', { password: 'x' }], ['POST', '/users/me/password', { currentPassword: 'x', newPassword: 'another-long-pass' }], ['POST', '/organizations/invites', { email: 'a@b.test', role: 'recruiter' }], ['PATCH', '/users/me', { name: 'Hacked' }]]) {
      const res = await harness.request(method, path, { token, body });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.code).toBe('DEMO_MODE');
    }
  });

  it('is a plain 404 for everything when demo mode is off', async () => {
    env.demo.enabled = false;
    expect((await harness.request('GET', '/demo/accounts')).status).toBe(404);
    expect((await harness.request('POST', '/demo/login', { body: { account: 'seeker' } })).status).toBe(404);
  });

  it('reset erases the visitors\' changes, including their uploaded resume files and sessions, and seeds fresh accounts', async () => {
    await demo.seed();
    const seekerToken = await signInAs('seeker');
    const { mongoose } = harness;
    const seeker = await mongoose.connection.collection('users').findOne({ email: 'seeker@demo.invalid' });
    const membership = await mongoose.connection.collection('memberships').findOne({ userId: seeker._id });
    await mongoose.connection.collection('uploadedfiles').insertOne({ orgId: membership.orgId, ownerUserId: seeker._id, mimetype: 'application/pdf', size: 4, data: Buffer.from('demo'), expiresAt: new Date(Date.now() + 3600e3), createdAt: new Date(), updatedAt: new Date() });
    expect(await mongoose.connection.collection('uploadedfiles').countDocuments({ ownerUserId: seeker._id })).toBe(1);

    const out = await demo.reset();
    expect(out).toEqual({ erased: 2, seeded: 2 });
    expect(await mongoose.connection.collection('uploadedfiles').countDocuments({})).toBe(0);
    expect(await mongoose.connection.collection('sessions').countDocuments({ userId: seeker._id })).toBe(0);
    // The old access token names a session that no longer exists.
    expect((await harness.request('GET', '/auth/me', { token: seekerToken })).status).toBe(401);
    // The new seeker is a different user.
    const fresh = await mongoose.connection.collection('users').findOne({ email: 'seeker@demo.invalid' });
    expect(String(fresh._id)).not.toBe(String(seeker._id));
  });

  it('the seeded recruiter cannot read another tenant\'s jobs', async () => {
    await demo.seed();
    const other = await harness.request('POST', '/auth/signup', { body: { name: 'Other Owner', email: 'owner@other.test', password: 'a-long-enough-password', organizationName: 'Other Co', role: 'org_admin' } });
    // signup is itself refused in demo mode; the other tenant is created with demo mode off, then the demo is switched back on.
    expect(other.status).toBe(403);
    env.demo.enabled = false;
    const created = await harness.request('POST', '/auth/signup', { body: { name: 'Other Owner', email: 'owner@other.test', password: 'a-long-enough-password', organizationName: 'Other Co', role: 'org_admin' } });
    expect(created.status).toBe(201);
    const otherMemberships = await harness.request('GET', '/organizations/my-memberships', { token: created.body.accessToken });
    const otherOrg = otherMemberships.body[0].orgId;
    await harness.request('POST', '/jobs', { token: created.body.accessToken, orgId: otherOrg, body: { title: 'Secret Role', description: 'Not for the demo recruiter to see, at all.', status: 'open' } });
    env.demo.enabled = true;
    const token = await signInAs('recruiter');
    const mine = await harness.request('GET', '/organizations/my-memberships', { token });
    const myOrg = mine.body[0].orgId;
    const asDemo = await harness.request('GET', '/jobs', { token, orgId: myOrg });
    expect(JSON.stringify(asDemo.body)).not.toContain('Secret Role');
    const crossTenant = await harness.request('GET', '/jobs', { token, orgId: otherOrg });
    expect([403, 404]).toContain(crossTenant.status);
  });
});

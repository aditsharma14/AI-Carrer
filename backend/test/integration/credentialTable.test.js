import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, createUser, createMembership } = require('./support/factories');
const { login } = require('./support/session');

// docs/quality/credentials.md: each credential against each event. This file is the cells that have no test elsewhere.
const PASSWORD = 'correct-horse-battery';

describe('what each event does to the credentials a person holds', () => {
  let harness;
  let orgId;
  let admin;
  const db = (name) => harness.mongoose.model(name).collection;
  const refresh = (cookie) => harness.request('POST', '/auth/refresh', { headers: { cookie, 'x-requested-with': 't' } });

  async function member(role, name) {
    const user = await createUser(harness.mongoose, { password: PASSWORD, name });
    const membership = await createMembership(harness.mongoose, { orgId, userId: user.id, role });
    const res = await harness.request('POST', '/auth/login', { body: { email: user.email, password: PASSWORD } });
    expect(res.status).toBe(200);
    const cookie = res.cookies.find((c) => c.startsWith('refreshToken=')).split(';')[0];
    return { user, membershipId: String(membership.id ?? membership._id), token: res.body.accessToken, cookie, request: (m, p, o = {}) => harness.request(m, p, { token: res.body.accessToken, orgId, ...o }) };
  }

  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => harness.stop());
  beforeEach(async () => {
    await harness.reset();
    const seed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgId = seed.organization.id;
    admin = await login(harness, seed);
  });

  it('removal ends the access to that organization at once, and nothing else of the person', async () => {
    const rae = await member('recruiter', 'Rae');
    expect((await rae.request('GET', '/jobs')).status).toBe(200);
    expect((await admin.request('DELETE', `/organizations/members/${rae.membershipId}`)).status).toBeLessThan(300);
    const after = await rae.request('GET', '/jobs');
    expect([401, 403, 404]).toContain(after.status);
    expect((await harness.request('GET', '/auth/me', { token: rae.token })).status).toBe(200); // still a person with an account
    expect((await refresh(rae.cookie)).status).toBe(200); // and still signed in elsewhere
  });

  it('demotion takes effect on the next request with the same access token', async () => {
    const bo = await member('org_admin', 'Bo');
    expect((await bo.request('GET', '/audit-log')).status).toBe(200);
    const patch = await admin.request('PATCH', `/organizations/members/${bo.membershipId}`, { body: { role: 'recruiter' } });
    expect(patch.status).toBeLessThan(300);
    expect((await bo.request('GET', '/audit-log')).status).toBe(403);
  });

  it('deleting the account ends the access token and the refresh token, and removes the membership', async () => {
    const rae = await member('recruiter', 'Rae');
    const gone = await harness.request('DELETE', '/users/me', { token: rae.token, body: { password: PASSWORD, confirm: 'DELETE' } });
    expect(gone.status).toBeLessThan(300);
    expect((await harness.request('GET', '/auth/me', { token: rae.token })).status).toBe(401);
    expect((await refresh(rae.cookie)).status).toBe(401);
    expect(await db('Membership').countDocuments({ userId: rae.user.id })).toBe(0);
    expect(await db('AccountToken').countDocuments({ userId: rae.user.id, usedAt: null })).toBe(0);
  });

  it('a password change ends the access token and the refresh token of every device', async () => {
    const rae = await member('recruiter', 'Rae');
    const second = await harness.request('POST', '/auth/login', { body: { email: rae.user.email, password: PASSWORD } });
    const cookie2 = second.cookies.find((c) => c.startsWith('refreshToken=')).split(';')[0];
    expect((await harness.request('POST', '/users/me/password', { token: rae.token, body: { currentPassword: PASSWORD, newPassword: 'a-different-long-password' } })).status).toBe(204);
    for (const [token, cookie] of [[rae.token, rae.cookie], [second.body.accessToken, cookie2]]) {
      expect((await harness.request('GET', '/auth/me', { token })).status).toBe(401);
      expect((await refresh(cookie)).status).toBe(401);
    }
  });
});

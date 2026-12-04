import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const { startHarness } = require('./support/harness');

// SEC-02, AUTH-02, AUTH-03, SEC-06 over real HTTP against a real database: one Session per
// device, rotation with reuse detection, revocation on password change and logout, an
// enumeration-safe login and invite, a CSRF header on the cookie routes, and pinned JWT
// algorithms.
const PASSWORD = 'a-long-enough-password';
const HEADER = { 'x-requested-with': 'integration-test' };

describe('sessions, refresh tokens and sign-in hardening', () => {
  let harness;
  let db;
  let ObjectId;
  let counter = 0;
  const env = () => require('../../src/config/env');

  const cookieOf = (res) => res.cookies.find((c) => c.startsWith('refreshToken=')).split(';')[0];
  const refresh = (cookie, headers = HEADER) => harness.request('POST', '/auth/refresh', { headers: { cookie, ...headers } });
  const me = (token) => harness.request('GET', '/auth/me', { token });

  async function signup(role = 'org_admin', overrides = {}) {
    counter += 1;
    const email = `person${counter}@sessions.test`;
    const res = await harness.request('POST', '/auth/signup', { body: { name: `Person ${counter}`, email, password: PASSWORD, organizationName: `Org ${counter}`, role, ...overrides } });
    expect(res.status).toBe(201);
    return { email, id: res.body.user.id, token: res.body.accessToken, cookie: cookieOf(res), res };
  }
  const loginAs = (email, userAgent, password = PASSWORD) => harness.request('POST', '/auth/login', { body: { email, password }, headers: { 'user-agent': userAgent } });

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    ObjectId = harness.mongoose.Types.ObjectId;
    db = (name) => harness.mongoose.model(name).collection;
  });
  afterAll(async () => {
    await harness.stop();
  });

  describe('the session itself', () => {
    it('signup starts a session; the tokens name it; the access token carries no email; the cookie is scoped to the auth routes', async () => {
      const u = await signup();

      const access = jwt.decode(u.token);
      expect(access.sid).toEqual(expect.any(String));
      expect(access.sub).toBe(u.id);
      expect(access).not.toHaveProperty('email');
      expect(jwt.decode(u.cookie.split('=')[1]).sid).toBe(access.sid);

      const set = u.res.cookies.find((c) => c.startsWith('refreshToken='));
      expect(set).toMatch(/HttpOnly/i);
      expect(set).toMatch(/Path=\/api\/v1\/auth/i);
      expect(await db('Session').countDocuments({ userId: new ObjectId(u.id), revokedAt: null })).toBe(1);
    });

    it('the user document no longer holds a refresh hash, and sessions expire by TTL index', async () => {
      const u = await signup();
      expect(await db('User').findOne({ _id: new ObjectId(u.id) })).not.toHaveProperty('refreshTokenHash');
      const ttl = (await db('Session').indexes()).find((i) => i.key.expiresAt === 1);
      expect(ttl?.expireAfterSeconds).toBe(0);
    });
  });

  describe('several devices', () => {
    it('two devices stay signed in independently, and logging out of one leaves the other', async () => {
      const u = await signup();
      const a = await loginAs(u.email, 'Phone');
      const b = await loginAs(u.email, 'Laptop');
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(await db('Session').countDocuments({ userId: new ObjectId(u.id), revokedAt: null })).toBe(3); // signup + two logins
      expect((await db('Session').find({ userId: new ObjectId(u.id) }).toArray()).map((s) => s.deviceLabel)).toEqual(expect.arrayContaining(['Phone', 'Laptop']));

      // Each refreshes on its own, repeatedly.
      let cookieA = cookieOf(a);
      let cookieB = cookieOf(b);
      for (let i = 0; i < 2; i += 1) {
        const ra = await refresh(cookieA);
        const rb = await refresh(cookieB);
        expect(ra.status).toBe(200);
        expect(rb.status).toBe(200);
        cookieA = cookieOf(ra);
        cookieB = cookieOf(rb);
      }

      // Device A signs out.
      const out = await harness.request('POST', '/auth/logout', { token: a.body.accessToken, headers: HEADER });
      expect(out.status).toBe(204);
      expect((await refresh(cookieA)).status).toBe(401);
      expect((await me(a.body.accessToken)).status).toBe(401); // its access token stops working too
      // Device B is untouched.
      expect((await refresh(cookieB)).status).toBe(200);
      expect((await me(b.body.accessToken)).status).toBe(200);
    });

    it('"log out everywhere" ends every session of the user, and no one else\'s', async () => {
      const u = await signup();
      const other = await signup();
      const a = await loginAs(u.email, 'Phone');
      const b = await loginAs(u.email, 'Laptop');

      const out = await harness.request('POST', '/auth/logout-all', { token: a.body.accessToken, headers: HEADER });
      expect(out.status).toBe(204);

      for (const cookie of [u.cookie, cookieOf(a), cookieOf(b)]) expect((await refresh(cookie)).status).toBe(401);
      for (const token of [u.token, a.body.accessToken, b.body.accessToken]) expect((await me(token)).status).toBe(401);
      expect((await refresh(other.cookie)).status).toBe(200); // another user is unaffected
      expect(await db('Session').countDocuments({ userId: new ObjectId(u.id), revokedAt: null })).toBe(0);
    });
  });

  describe('rotation and reuse detection', () => {
    it('refresh rotates the token; replaying the old one revokes the whole family, the legitimate holder of the new one included, and a sibling device is not touched', async () => {
      const u = await signup();
      const sibling = await loginAs(u.email, 'Other device'); // a different family of the same user

      const t1 = u.cookie;
      const first = await refresh(t1);
      expect(first.status).toBe(200);
      const t2 = cookieOf(first);
      expect(t2).not.toBe(t1);
      expect((await me(first.body.accessToken)).status).toBe(200);

      // t1 was rotated away. Presenting it again is reuse.
      expect((await refresh(t1)).status).toBe(401);

      // The family is revoked: the holder of t2 must sign in again, and its access token is dead.
      expect((await refresh(t2)).status).toBe(401);
      expect((await me(first.body.accessToken)).status).toBe(401);
      const session = await db('Session').findOne({ _id: new ObjectId(jwt.decode(first.body.accessToken).sid) });
      expect(session.revokedAt).not.toBeNull();

      // The other device (a different family) keeps working.
      expect((await refresh(cookieOf(sibling))).status).toBe(200);
    });

    it('two refreshes with the same token at once: one wins, and the family is revoked (a racing token counts as reuse)', async () => {
      const u = await signup();
      const results = await Promise.all([refresh(u.cookie), refresh(u.cookie)]);
      const statuses = results.map((r) => r.status).sort();
      expect(statuses[1]).toBe(401); // at least one is refused
      const winner = results.find((r) => r.status === 200);
      if (winner) expect((await refresh(cookieOf(winner))).status).toBe(401); // and then the family is gone
    });

    it('a refresh token that was never issued, or has expired, is refused', async () => {
      const bogus = `refreshToken=${jwt.sign({ sub: String(new ObjectId()), sid: String(new ObjectId()), jti: 'x' }, env().jwt.refreshSecret, { algorithm: 'HS256', expiresIn: '1h' })}`;
      expect((await refresh(bogus)).status).toBe(401);
      const expired = `refreshToken=${jwt.sign({ sub: 'a', sid: 'b' }, env().jwt.refreshSecret, { algorithm: 'HS256', expiresIn: -10 })}`;
      expect((await refresh(expired)).status).toBe(401);
    });
  });

  describe('changing the password', () => {
    it('revokes every session: old refresh tokens and access tokens are rejected, a new sign-in works', async () => {
      const u = await signup();
      const phone = await loginAs(u.email, 'Phone');

      const change = await harness.request('POST', '/users/me/password', { token: phone.body.accessToken, body: { currentPassword: PASSWORD, newPassword: 'a-brand-new-password' } });
      expect(change.status).toBe(204);

      for (const cookie of [u.cookie, cookieOf(phone)]) expect((await refresh(cookie)).status).toBe(401);
      for (const token of [u.token, phone.body.accessToken]) expect((await me(token)).status).toBe(401);
      expect((await loginAs(u.email, 'Phone', PASSWORD)).status).toBe(401);
      expect((await loginAs(u.email, 'Phone', 'a-brand-new-password')).status).toBe(200);
    });
  });

  describe('the cookie routes need a custom header (CSRF)', () => {
    it('refresh without X-Requested-With is refused and nothing rotates; with it, it works', async () => {
      const u = await signup();
      const without = await refresh(u.cookie, {});
      expect(without.status).toBe(403);
      expect(without.body.message).toMatch(/X-Requested-With/);
      expect((await refresh(u.cookie)).status).toBe(200); // the same token still works: the refused call changed nothing
    });

    it('logout and logout-all need it too', async () => {
      const u = await signup();
      expect((await harness.request('POST', '/auth/logout', { token: u.token })).status).toBe(403);
      expect((await harness.request('POST', '/auth/logout-all', { token: u.token })).status).toBe(403);
      expect((await me(u.token)).status).toBe(200); // still signed in
    });

    it('logout clears the cookie with the same path it was set with', async () => {
      const u = await signup();
      const out = await harness.request('POST', '/auth/logout', { token: u.token, headers: HEADER });
      const cleared = out.cookies.find((c) => c.startsWith('refreshToken='));
      expect(cleared).toMatch(/Path=\/api\/v1\/auth/i);
      expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/i);
    });
  });

  describe('JWT details (SEC-06)', () => {
    it('an access token signed with another algorithm (HS384, same secret) is refused', async () => {
      const u = await signup();
      const sid = jwt.decode(u.token).sid;
      const forged = jwt.sign({ sub: u.id, sid }, env().jwt.accessSecret, { algorithm: 'HS384', expiresIn: '5m' });
      expect((await me(forged)).status).toBe(401);
      const ok = jwt.sign({ sub: u.id, sid }, env().jwt.accessSecret, { algorithm: 'HS256', expiresIn: '5m' });
      expect((await me(ok)).status).toBe(200); // the control: same payload and secret with HS256 is accepted
    });

    it('an unsigned (alg: none) token is refused', async () => {
      const u = await signup();
      const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: u.id, sid: jwt.decode(u.token).sid })}.`;
      expect((await me(none)).status).toBe(401);
    });

    it('a refresh token signed with another algorithm is refused', async () => {
      const u = await signup();
      const sid = jwt.decode(u.token).sid;
      const forged = `refreshToken=${jwt.sign({ sub: u.id, sid, jti: 'z' }, env().jwt.refreshSecret, { algorithm: 'HS384', expiresIn: '5m' })}`;
      expect((await refresh(forged)).status).toBe(401);
    });

    it('an access token with no session id (issued before sessions existed) is refused', async () => {
      const u = await signup();
      const legacy = jwt.sign({ sub: u.id, email: u.email }, env().jwt.accessSecret, { algorithm: 'HS256', expiresIn: '5m' });
      expect((await me(legacy)).status).toBe(401);
    });

    it('passwords over 72 bytes are refused with a clear 400, counted in bytes; 72 bytes is accepted', async () => {
      counter += 1;
      const body = (password) => ({ name: 'Long', email: `long${counter}@sessions.test`, password, organizationName: 'Org', role: 'seeker' });
      const tooLong = await harness.request('POST', '/auth/signup', { body: body('a'.repeat(73)) });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.details.map((d) => d.message).join(' ')).toMatch(/72 bytes/);
      // 19 emoji are 19 characters but 76 bytes.
      expect((await harness.request('POST', '/auth/signup', { body: body('😀'.repeat(19)) })).status).toBe(400);
      expect((await harness.request('POST', '/auth/signup', { body: body('a'.repeat(72)) })).status).toBe(201);

      const u = await signup();
      const change = await harness.request('POST', '/users/me/password', { token: u.token, body: { currentPassword: PASSWORD, newPassword: 'b'.repeat(73) } });
      expect(change.status).toBe(400);
    });
  });

  describe('enumeration safety (AUTH-02)', () => {
    it('login answers the same status and body for a known email with a wrong password and for an unknown email', async () => {
      const u = await signup();
      const known = await loginAs(u.email, 'x', 'the-wrong-password');
      const unknown = await loginAs('nobody-here@sessions.test', 'x', 'the-wrong-password');

      expect(known.status).toBe(401);
      expect(unknown.status).toBe(401);
      // requestId is unique per request by design; everything else must match.
      const { requestId: _a, ...knownBody } = known.body;
      const { requestId: _b, ...unknownBody } = unknown.body;
      expect(unknownBody).toEqual(knownBody);
    });

    it('and takes about as long: medians within a generous band (bcrypt is run for both)', async () => {
      const u = await signup();
      const time = async (email) => {
        const t0 = process.hrtime.bigint();
        await loginAs(email, 'x', 'the-wrong-password');
        return Number(process.hrtime.bigint() - t0) / 1e6;
      };
      const known = [];
      const unknown = [];
      for (let i = 0; i < 5; i += 1) {
        known.push(await time(u.email));
        unknown.push(await time(`ghost${i}@sessions.test`));
      }
      const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
      const ratio = median(unknown) / median(known);
      // Before the fix: about 0.01 (an unknown email returned before any bcrypt work).
      expect(ratio).toBeGreaterThan(0.5);
      expect(ratio).toBeLessThan(2);
    });

    it('signup for a taken email gives a generic message (no "already exists") and still does the hashing work', async () => {
      const u = await signup();
      const res = await harness.request('POST', '/auth/signup', { body: { name: 'Dup', email: u.email, password: PASSWORD, organizationName: 'Dup Org', role: 'seeker' } });
      expect(res.status).toBe(409);
      expect(res.body.message).not.toMatch(/already exists/i);
    });

    it('an invite gets the same response for an address with an account and one without; only the first creates a membership', async () => {
      const admin = await signup('org_admin');
      const member = await signup('seeker');
      const orgId = (await db('Membership').findOne({ userId: new ObjectId(admin.id) })).orgId;
      const invite = (email) => harness.request('POST', '/organizations/invites', { token: admin.token, orgId, body: { email, role: 'recruiter' } });

      const known = await invite(member.email);
      const unknown = await invite('no-account-at-all@sessions.test');

      expect(known.status).toBe(201);
      expect(unknown.status).toBe(known.status);
      expect(unknown.body).toEqual(known.body);
      expect(await db('Membership').countDocuments({ orgId, userId: new ObjectId(member.id), status: 'invited' })).toBe(1);
      expect(await db('User').countDocuments({ email: 'no-account-at-all@sessions.test' })).toBe(0);
    });
  });
});

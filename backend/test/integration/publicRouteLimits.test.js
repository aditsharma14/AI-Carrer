import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

// The limits on the routes anyone can call, at their DEFAULT values, on the real routes and real Redis. Everybody below is "behind one
// address" (X-Forwarded-For, TRUST_PROXY=1), unique to this run. docs/PUBLIC-ROUTE-LIMITS.md says what each limit is and why.
process.env.RATE_LIMIT_STORE = 'redis';
process.env.TRUST_PROXY = '1';
for (const name of ['AUTH', 'LOGIN', 'SIGNUP', 'SIGNUP_FAILED', 'MALFORMED', 'FORGOT', 'LINK', 'DEMO', 'REFRESH', 'REFRESH_IP', 'ACCOUNT', 'ACCOUNT_IP', 'IP']) {
  process.env[`RATE_LIMIT_${name}_MAX`] = '';
}

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser } = require('./support/factories');

const run = crypto.randomUUID().slice(0, 8);
let seq = 0;
const unique = (prefix) => `${prefix}-${run}-${++seq}`;
const newAddress = () => `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(++seq % 250) + 1}`;
const NEW_PASSWORD = 'A-brand-new-password-9!';

// Nothing here depends on the AI service, so it runs in the first pass of CI only (the passes with the AI service flags on repeat the same suite;
// three copies of a test that takes minutes would push the job past its time limit).
const describeOnce = describe.skipIf(Boolean(process.env.AI_SERVICE_URL));

describeOnce('the public routes at their default limits', () => {
  let harness;
  let tokens;
  beforeAll(async () => {
    harness = await startHarness();
    tokens = require('../../src/modules/identity/accountToken.service');
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
  });

  const post = (path, ip, body, headers = {}) => harness.request('POST', path, { body, headers: { 'x-forwarded-for': ip, ...headers } });
  const login = (ip, email, password) => post('/auth/login', ip, { email, password });
  const signup = (ip, email) =>
    post('/auth/signup', ip, { name: 'Student', email, password: 'a-long-enough-password', organizationName: unique('Class'), role: 'seeker' });

  describe('1. a successful reset', () => {
    it('lets that person sign in from the same address with the new password, also when the account-wide limit is reached', async () => {
      const user = await createUser(harness.mongoose, { email: `${unique('reset')}@example.test` });
      const ip = newAddress();
      for (let i = 0; i < 5; i += 1) expect((await login(ip, user.email, 'wrong-password-1')).status).toBe(401);
      for (let i = 0; i < 5; i += 1) expect((await login(newAddress(), user.email, 'wrong-password-1')).status).toBe(401); // 10 in all
      expect((await login(ip, user.email, user.password)).status).toBe(429); // this address is refused now

      const token = await tokens.issue({ userId: user.id, purpose: 'reset_password', credentialVersion: 0 });
      expect((await post('/auth/reset-password', ip, { token, password: NEW_PASSWORD })).status).toBe(200);
      expect((await login(ip, user.email, NEW_PASSWORD)).status).toBe(200);
    });

    it('does not clear the way for strangers: another address still cannot try, a wrong password from the same address is still counted', async () => {
      const user = await createUser(harness.mongoose, { email: `${unique('reset')}@example.test` });
      const ip = newAddress();
      for (let i = 0; i < 10; i += 1) await login(i < 5 ? ip : newAddress(), user.email, 'wrong-password-1');
      const token = await tokens.issue({ userId: user.id, purpose: 'reset_password', credentialVersion: 0 });
      expect((await post('/auth/reset-password', ip, { token, password: NEW_PASSWORD })).status).toBe(200);
      expect((await login(newAddress(), user.email, 'guess-after-reset-1')).status).toBe(429); // a stranger's address: still refused
      expect((await login(newAddress(), user.email, NEW_PASSWORD)).status).toBe(429); // and so is a new address with the right password: the owner waits or is already known
      // a reset link that fails clears nothing
      const other = await createUser(harness.mongoose, { email: `${unique('reset')}@example.test` });
      const otherIp = newAddress();
      for (let i = 0; i < 5; i += 1) await login(otherIp, other.email, 'wrong-password-1');
      expect((await post('/auth/reset-password', otherIp, { token: `${other.id}.not-a-real-secret-at-all`, password: NEW_PASSWORD })).status).toBe(400);
      expect((await login(otherIp, other.email, other.password)).status).toBe(429);
    });
  });

  describe('2. sign-up', () => {
    it('a class of 100 on one address all get in; repeated failures are still stopped', async () => {
      const ip = newAddress();
      const statuses = [];
      for (let i = 0; i < 100; i += 1) statuses.push((await signup(ip, `${unique('student')}@example.test`)).status);
      expect(statuses.filter((s) => s !== 201)).toEqual([]);
      // abuse is stopped by the failures: the same address already taken, over and over
      const taken = `${unique('taken')}@example.test`;
      await signup(ip, taken);
      const again = [];
      for (let i = 0; i < 80; i += 1) again.push((await signup(ip, taken)).status);
      expect(again[0]).toBe(409);
      expect(again.at(-1)).toBe(429);
      expect(again.filter((s) => s === 409).length).toBeLessThanOrEqual(60);
    }, 180_000);
  });

  describe('4. the links people open from their email', () => {
    it('100 valid links use up nothing: verify-email, then forgot-password and a reset from the same address still work', async () => {
      const ip = newAddress();
      const users = [];
      for (let i = 0; i < 100; i += 1) users.push(await createUser(harness.mongoose, { email: `${unique('link')}@example.test` }));
      const statuses = [];
      for (const u of users) {
        const token = await tokens.issue({ userId: u.id, purpose: 'verify_email', email: u.email });
        statuses.push((await post('/auth/verify-email', ip, { token })).status);
      }
      expect(statuses.filter((s) => s !== 200)).toEqual([]);
      expect((await post('/auth/forgot-password', ip, { email: users[0].email })).status).toBe(202);
      const token = await tokens.issue({ userId: users[1].id, purpose: 'reset_password', credentialVersion: 0 });
      expect((await post('/auth/reset-password', ip, { token, password: NEW_PASSWORD })).status).toBe(200);
    }, 120_000);

    it('links that fail are counted, per route: guessing at one does not stop another', async () => {
      const ip = newAddress();
      const bad = [];
      for (let i = 0; i < 70; i += 1) bad.push((await post('/auth/verify-email', ip, { token: `${'a'.repeat(24)}.${i}${'b'.repeat(30)}` })).status);
      expect(bad[0]).toBe(400);
      expect(bad.at(-1)).toBe(429);
      expect((await post('/auth/forgot-password', ip, { email: 'someone@example.test' })).status).toBe(202); // its own counter
      expect((await post('/auth/confirm-email-change', ip, { token: `${'a'.repeat(24)}.${'b'.repeat(30)}` })).status).toBe(400);
    });
  });

  describe('5. the login limit', () => {
    it('counts only wrong passwords: 150 malformed requests and 120 refused ones leave a correct password working', async () => {
      const user = await createUser(harness.mongoose, { email: `${unique('five')}@example.test` });
      const ip = newAddress();
      const malformed = [];
      for (let i = 0; i < 150; i += 1) malformed.push((await post('/auth/login', ip, { email: 'not-an-email' })).status);
      expect(malformed[0]).toBe(400);
      expect(malformed.at(-1)).toBe(429); // malformed requests have a limit of their own
      expect((await login(ip, user.email, user.password)).status).toBe(200); // and it does not stop a correct password

      const target = await createUser(harness.mongoose, { email: `${unique('five')}@example.test` });
      for (let i = 0; i < 5; i += 1) await login(ip, target.email, 'wrong-password-1');
      for (let i = 0; i < 120; i += 1) expect((await login(ip, target.email, 'wrong-password-1')).status).toBe(429); // refused, not hashed, not counted
      const another = await createUser(harness.mongoose, { email: `${unique('five')}@example.test` });
      expect((await login(ip, another.email, another.password)).status).toBe(200);
    }, 120_000);
  });
});

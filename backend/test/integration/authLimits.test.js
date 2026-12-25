import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

// The real app, real routes, real Redis counters (RATE_LIMIT_STORE=redis), and the real limits, not the
// raised ones the other integration files run with. Every person is "behind one office address": they
// share an X-Forwarded-For value (TRUST_PROXY=1), which is unique to this run so earlier runs cannot count.
process.env.RATE_LIMIT_STORE = 'redis';
process.env.TRUST_PROXY = '1';
process.env.RATE_LIMIT_AUTH_MAX = '';
process.env.RATE_LIMIT_LOGIN_MAX = '12'; // the real default is 100; a smaller one keeps the test quick, the mechanism is the same
process.env.RATE_LIMIT_SIGNUP_MAX = '';
process.env.RATE_LIMIT_REFRESH_MAX = '';
process.env.RATE_LIMIT_REFRESH_IP_MAX = '60';
process.env.RATE_LIMIT_ACCOUNT_MAX = '';
process.env.RATE_LIMIT_ACCOUNT_IP_MAX = '';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser } = require('./support/factories');

const run = crypto.randomUUID().slice(0, 8);
let ipSeq = 0;
const newAddress = () => `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(++ipSeq % 250) + 1}`;

describe('sign-in, sign-up and refresh limits, on the real routes and Redis', () => {
  let harness;
  let redis;
  beforeAll(async () => {
    harness = await startHarness();
    redis = require('../../src/config/redis').cacheConnection;
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
  });

  const login = (ip, email, password) =>
    harness.request('POST', '/auth/login', { body: { email, password }, headers: { 'x-forwarded-for': ip } });
  const cookieOf = (res) => /refreshToken=([^;]+)/.exec(res.cookies.join(';'))?.[1];
  const refresh = (ip, cookie) =>
    harness.request('POST', '/auth/refresh', { headers: { 'x-forwarded-for': ip, 'x-requested-with': 'XMLHttpRequest', cookie: `refreshToken=${cookie}` } });
  // 15 minutes pass: every counter of the auth tiers is over
  const windowPasses = async () => {
    const keys = await redis.keys('rl:*');
    await Promise.all(keys.map((k) => redis.pexpire(k, 1)));
    await new Promise((r) => setTimeout(r, 20));
  };
  async function people(count) {
    const list = [];
    for (let i = 0; i < count; i += 1) {
      const user = await createUser(harness.mongoose, { email: `p${i}-${run}-${Math.random().toString(36).slice(2, 7)}@example.test` });
      list.push(user);
    }
    return list;
  }

  it('successful sign-ins do not use up the address limit: 40 people sign in from one address', async () => {
    const ip = newAddress();
    const users = await people(40);
    const statuses = [];
    for (const u of users) statuses.push((await login(ip, u.email, u.password)).status);
    expect(statuses.filter((s) => s !== 200)).toEqual([]);
  });

  it('wrong passwords are still counted per address, and the address is stopped after a fair number', async () => {
    const ip = newAddress();
    const [u] = await people(1);
    const statuses = [];
    for (let i = 0; i < 15; i += 1) statuses.push((await login(ip, `nobody${i}-${run}@example.test`, 'wrong-password-1')).status);
    expect(statuses[0]).toBe(401);
    expect(statuses.at(-1)).toBe(429);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    expect((await login(newAddress(), u.email, u.password)).status).toBe(200); // another address is untouched
  });

  it('refresh has its own counter: 25 people signed in, refreshing five more times each, then a correct password still works', async () => {
    const ip = newAddress();
    const users = await people(25);
    const sessions = [];
    for (const u of users) sessions.push({ u, cookie: cookieOf(await login(ip, u.email, u.password)) });
    const statuses = [];
    for (let round = 0; round < 5; round += 1) {
      for (const s of sessions) {
        const res = await refresh(ip, s.cookie);
        statuses.push(res.status);
        s.cookie = cookieOf(res) || s.cookie;
      }
    }
    expect(statuses.filter((s) => s !== 200)).toEqual([]);
    expect((await login(ip, users[0].email, users[0].password)).status).toBe(200);
  });

  it('one session that refreshes in a loop is stopped on its own; the others on the same address are not', async () => {
    const ip = newAddress();
    const [a, b] = await people(2);
    let cookieA = cookieOf(await login(ip, a.email, a.password));
    const cookieB = cookieOf(await login(ip, b.email, b.password));
    const statuses = [];
    for (let i = 0; i < 35; i += 1) {
      const res = await refresh(ip, cookieA);
      statuses.push(res.status);
      cookieA = cookieOf(res) || cookieA;
    }
    expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(30).every((s) => s === 429)).toBe(true);
    expect((await refresh(ip, cookieB)).status).toBe(200);
  });

  it('refresh with no or invalid tokens is stopped by the address ceiling, and does not touch signing in', async () => {
    const ip = newAddress();
    const [u] = await people(1);
    const statuses = [];
    for (let i = 0; i < 65; i += 1) statuses.push((await refresh(ip, `not-a-token-${i}`)).status);
    expect(statuses.slice(0, 60).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(60).every((s) => s === 429)).toBe(true);
    expect((await login(ip, u.email, u.password)).status).toBe(200);
  });

  it('60 people on one address sign in, work and refresh for a simulated hour (four 15-minute windows): nobody is signed out', async () => {
    const ip = newAddress();
    const users = await people(60);
    const sessions = [];
    const refused = [];
    for (const u of users) {
      const res = await login(ip, u.email, u.password);
      if (res.status !== 200) refused.push(['login', res.status]);
      sessions.push({ cookie: cookieOf(res) });
    }
    for (let window = 0; window < 4; window += 1) {
      // in each window every person refreshes (their access token lasts 15 minutes) and, worst case, reloads twice more
      for (let burst = 0; burst < 3; burst += 1) {
        for (const s of sessions) {
          const res = await refresh(ip, s.cookie);
          if (res.status !== 200) refused.push(['refresh', res.status]);
          s.cookie = cookieOf(res) || s.cookie;
        }
      }
      await windowPasses();
    }
    expect(refused).toEqual([]);
    expect((await login(ip, users[0].email, users[0].password)).status).toBe(200);
  }, 120_000);

// Guessing at ONE account from many addresses. The address limit cannot see it: each address stays within its own limit.
  describe('wrong passwords for one account, from many addresses', () => {
  const passwordHash = require('../../src/modules/identity/passwordHash');

  const address = (n) => `172.16.${(n / 250) | 0}.${(n % 250) + 1}`;
  const attack = async (email, count, from = 0) => {
    const statuses = [];
    for (let i = 0; i < count; i += 1) statuses.push((await login(address(from + i), email, 'wrong-password-1')).status);
    return statuses;
  };
  const windowPassesForAccounts = async () => {
    const keys = await redis.keys('signin:*');
    await Promise.all(keys.map((k) => redis.pexpire(k, 1)));
    await new Promise((r) => setTimeout(r, 20));
  };
  const spyOnHash = () => {
    const calls = { n: 0 };
    const original = passwordHash.compare;
    passwordHash.compare = (...args) => {
      calls.n += 1;
      return original(...args);
    };
    return { calls, restore: () => (passwordHash.compare = original) };
  };

  it('120 wrong passwords from 120 addresses: the first 10 are answered 401, the rest 429 before any hash is made', async () => {
    const [u] = [await createUser(harness.mongoose, { email: `target-${run}-a@example.test` })];
    const spy = spyOnHash();
    try {
      const statuses = await attack(u.email, 120, 1000);
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses.slice(10).every((s) => s === 429)).toBe(true);
      expect(spy.calls.n).toBe(10); // 110 refused attempts cost no hashing
    } finally {
      spy.restore();
    }
  });

  it('an account that does not exist is treated the same way: same answers, and no hashing past the limit either', async () => {
    const spy = spyOnHash();
    try {
      const statuses = await attack(`nobody-${run}@example.test`, 30, 2000);
      expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
      expect(statuses.slice(10).every((s) => s === 429)).toBe(true);
      expect(spy.calls.n).toBe(10);
    } finally {
      spy.restore();
    }
  });

  it('the refusal says the same thing for a real and an unknown account, and names when to come back', async () => {
    const real = await createUser(harness.mongoose, { email: `target-${run}-b@example.test` });
    await attack(real.email, 11, 3000);
    await attack(`ghost-${run}@example.test`, 11, 4000);
    const a = await login(address(3500), real.email, 'wrong-password-1');
    const b = await login(address(4500), `ghost-${run}@example.test`, 'wrong-password-1');
    expect([a.status, b.status]).toEqual([429, 429]);
    expect({ ...a.body, requestId: 0 }).toEqual({ ...b.body, requestId: 0 });
    expect(Number(a.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(a.headers.get('retry-after'))).toBeLessThanOrEqual(900);
  });

  it('the owner, from the address they have signed in from before, is not locked out by the attack', async () => {
    const owner = await createUser(harness.mongoose, { email: `owner-${run}@example.test` });
    expect((await login('192.0.2.77', owner.email, owner.password)).status).toBe(200); // their usual address
    await attack(owner.email, 40, 5000);
    expect((await login('192.0.2.77', owner.email, owner.password)).status).toBe(200);
    // from a new address they wait for the window: the lock is not longer than 15 minutes, and it ends by itself
    const fromNew = await login('192.0.2.78', owner.email, owner.password);
    expect(fromNew.status).toBe(429);
    await windowPassesForAccounts();
    expect((await login('192.0.2.78', owner.email, owner.password)).status).toBe(200);
  });

  it('one address gets 5 wrong tries per account, a correct password takes the count back, other accounts are not affected', async () => {
    const a = await createUser(harness.mongoose, { email: `pair-a-${run}@example.test` });
    const b = await createUser(harness.mongoose, { email: `pair-b-${run}@example.test` });
    const ip = '198.51.100.40';
    for (let i = 0; i < 4; i += 1) expect((await login(ip, a.email, 'wrong-password-1')).status).toBe(401);
    expect((await login(ip, a.email, a.password)).status).toBe(200);
    for (let i = 0; i < 5; i += 1) expect((await login(ip, a.email, 'wrong-password-1')).status).toBe(401);
    expect((await login(ip, a.email, 'wrong-password-1')).status).toBe(429);
    expect((await login(ip, b.email, b.password)).status).toBe(200); // the same address, another account
    expect((await login('198.51.100.41', a.email, a.password)).status).toBe(200); // the same account, another address
  });

  it('the counters live in Redis with an expiry (a key that never expires would lock someone out for good)', async () => {
    await login('198.51.100.50', `ttl-${run}@example.test`, 'wrong-password-1');
    const keys = await redis.keys('signin:*');
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(await redis.pttl(key)).toBeGreaterThan(0);
    for (const key of keys) expect(key).not.toContain('@'); // the address typed is never stored as text
  });
});
});

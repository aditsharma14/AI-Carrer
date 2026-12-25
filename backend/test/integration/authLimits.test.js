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
});

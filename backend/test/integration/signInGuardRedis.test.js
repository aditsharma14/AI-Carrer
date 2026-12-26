import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const redisModule = require('../../src/config/redis');
const guard = require('../../src/modules/identity/signInGuard');

// The sign-in counters in a real Redis, called directly: the scripts, the key names, the times they live and the numbers the limits default
// to. (The same limits through the real routes are in authLimits.test.js; the JavaScript around the scripts is in signInGuard.unit.test.js.)
const redis = () => redisModule.cacheConnection;
const email = () => `guard-${crypto.randomUUID()}@example.test`;
const ADDRESS = '198.51.100.7';
const WINDOW = 15 * 60 * 1000;
const KNOWN = 30 * 24 * 60 * 60 * 1000;
const saved = {};
const NAMES = ['RATE_LIMIT_ACCOUNT_IP_MAX', 'RATE_LIMIT_ACCOUNT_MAX', 'RATE_LIMIT_AUTH_MAX'];

let harness;
beforeAll(async () => {
  harness = await startHarness(); // connects Redis and MongoDB the way the other integration tests do
});
afterAll(async () => {
  await harness.stop();
});
beforeEach(() => {
  for (const name of NAMES) {
    saved[name] = process.env[name];
    delete process.env[name]; // the defaults, not the lifted limits the integration setup puts there
  }
});
afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
});

const counts = async (keys) => (await Promise.all(keys.map((k) => redis().get(k)))).map((v) => (v === null ? null : Number(v)));

describe('the sign-in counters', () => {
  it('count an attempt on the pair and the account for the window, and the address is not known yet', async () => {
    const mail = email();
    const keys = guard.keysFor(mail, ADDRESS);
    const { known } = await guard.attempt(mail, ADDRESS);
    expect(known).toBe(false);
    expect(await counts(keys)).toEqual([1, 1, null]);
    for (const key of keys.slice(0, 2)) {
      const ttl = await redis().pttl(key);
      expect(ttl).toBeGreaterThan(WINDOW - 5000);
      expect(ttl).toBeLessThanOrEqual(WINDOW);
    }
    await guard.attempt(mail, ADDRESS);
    expect(await counts(keys)).toEqual([2, 2, null]);
    expect(await redis().pttl(keys[0])).toBeGreaterThan(WINDOW - 5000); // the second attempt did not move the end of the window
  });

  it('refuse the 6th attempt from one address for one account, and the 11th for one account from any addresses, with the time left, counting nothing more', async () => {
    const mail = email();
    const keys = guard.keysFor(mail, ADDRESS);
    for (let i = 0; i < 5; i++) await guard.attempt(mail, ADDRESS);
    const refused = await guard.attempt(mail, ADDRESS).catch((e) => e);
    expect(refused).toMatchObject({ statusCode: 429, message: 'Too many sign-in attempts. Try again later, or reset the password.' });
    expect(refused.retryAfterSeconds).toBeGreaterThan(WINDOW / 1000 - 6);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(WINDOW / 1000);
    expect(await counts(keys)).toEqual([5, 5, null]); // the refused attempt was not counted
    for (let i = 0; i < 5; i++) await guard.attempt(mail, `203.0.113.${i + 1}`); // five more from five other addresses: the account has 10
    const account = await guard.attempt(mail, '203.0.113.99').catch((e) => e);
    expect(account).toMatchObject({ statusCode: 429 });
    expect(account.retryAfterSeconds).toBeGreaterThan(WINDOW / 1000 - 6);
    expect(await redis().get(keys[1])).toBe('10');
  });

  it('take their limits from the environment, the pair\'s own variable before the general one, and 5 and 10 when nothing is set', async () => {
    const mail = email();
    process.env.RATE_LIMIT_ACCOUNT_IP_MAX = '2';
    await guard.attempt(mail, ADDRESS);
    await guard.attempt(mail, ADDRESS);
    await expect(guard.attempt(mail, ADDRESS)).rejects.toMatchObject({ statusCode: 429 });
    delete process.env.RATE_LIMIT_ACCOUNT_IP_MAX;
    process.env.RATE_LIMIT_AUTH_MAX = '3'; // the general variable raises both when the own one is not set
    const other = email();
    for (let i = 0; i < 3; i++) await guard.attempt(other, ADDRESS);
    await expect(guard.attempt(other, ADDRESS)).rejects.toMatchObject({ statusCode: 429 });
    process.env.RATE_LIMIT_ACCOUNT_MAX = '4'; // the account's own variable wins over the general one
    process.env.RATE_LIMIT_AUTH_MAX = '100';
    const third = email();
    for (let i = 0; i < 4; i++) await guard.attempt(third, `203.0.113.${i + 1}`);
    await expect(guard.attempt(third, '203.0.113.50')).rejects.toMatchObject({ statusCode: 429 });
  });

  it('give an attempt back when it was not a wrong password, and a correct password clears the pair, remembers the address for 30 days, keeps the account count less one', async () => {
    const mail = email();
    const keys = guard.keysFor(mail, ADDRESS);
    const first = await guard.attempt(mail, ADDRESS);
    await first.settle('other');
    expect(await counts(keys)).toEqual([0, 0, null]);
    const wrong = await guard.attempt(mail, ADDRESS);
    await wrong.settle('wrong');
    await (await guard.attempt(mail, '203.0.113.9')).settle('wrong'); // another address: the account has 2, this pair has 1, the other pair 1
    expect(await counts(keys)).toEqual([1, 2, null]);
    const right = await guard.attempt(mail, ADDRESS);
    await right.settle('correct');
    expect(await counts(keys)).toEqual([null, 2, 1]);
    const ttl = await redis().pttl(keys[2]);
    expect(ttl).toBeGreaterThan(KNOWN - 5000);
    expect(ttl).toBeLessThanOrEqual(KNOWN);
    expect((await guard.attempt(mail, ADDRESS)).known).toBe(true);
    expect((await guard.attempt(mail, '203.0.113.10')).known).toBe(false); // known to the pair, not to the account
  });

  it('never take a count below zero, and let a known address through when the account is at its limit but not when the pair is', async () => {
    const mail = email();
    const keys = guard.keysFor(mail, ADDRESS);
    const a = await guard.attempt(mail, ADDRESS);
    await a.settle('other');
    await a.settle('other'); // settled twice: still not below zero
    expect(await counts(keys)).toEqual([0, 0, null]);
    await (await guard.attempt(mail, ADDRESS)).settle('correct');
    for (let i = 0; i < 10; i++) await redis().incr(keys[1]);
    expect((await guard.attempt(mail, ADDRESS)).known).toBe(true); // the owner's usual address gets in though strangers used up the account's allowance
    await expect(guard.attempt(mail, '203.0.113.77')).rejects.toMatchObject({ statusCode: 429 });
    process.env.RATE_LIMIT_ACCOUNT_IP_MAX = '1';
    await redis().set(keys[0], '1');
    await expect(guard.attempt(mail, ADDRESS)).rejects.toMatchObject({ statusCode: 429 }); // the pair's own limit still holds for a known address
  });

  it('vouch for an address after a reset link: clears the pair, remembers the address for 30 days, leaves the account count alone', async () => {
    const mail = email();
    const keys = guard.keysFor(mail, ADDRESS);
    await (await guard.attempt(mail, ADDRESS)).settle('wrong');
    await guard.vouchForAddress(mail, ADDRESS);
    expect(await counts(keys)).toEqual([null, 1, 1]);
    const ttl = await redis().pttl(keys[2]);
    expect(ttl).toBeGreaterThan(KNOWN - 5000);
    expect(ttl).toBeLessThanOrEqual(KNOWN);
  });

  it('use these key names, which hold only hashes of the address and the account', () => {
    const [pair, account, known] = guard.keysFor('Ada@Example.test', ADDRESS);
    const digest = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
    expect(account).toBe(`signin:account:${digest('ada@example.test')}`);
    expect(pair).toMatch(/^signin:pair:[0-9a-f]{32}:[0-9a-f]{32}$/);
    expect(known).toMatch(/^signin:known:[0-9a-f]{32}:[0-9a-f]{32}$/);
    expect(pair.split(':')[2]).toBe(digest('ada@example.test'));
    expect(pair.split(':')[3]).toBe(known.split(':')[3]);
  });
});

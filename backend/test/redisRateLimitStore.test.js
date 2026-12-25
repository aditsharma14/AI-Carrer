import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RedisRateLimitStore = require('../src/middleware/redisRateLimitStore');
const logger = require('../src/config/logger');

afterEach(() => vi.restoreAllMocks());

// The store with a stand-in client. The behaviour against a real Redis is in
// test/integration/rateLimitShared.test.js; this checks the contract and the failure path.
const storeWith = (client) => {
  const store = new RedisRateLimitStore({ client, prefix: 'rl:t:' });
  store.init({ windowMs: 60000 });
  return store;
};

describe('RedisRateLimitStore (SEC-05)', () => {
  it('increments through one script call, on a prefixed key, and reports the reset time', async () => {
    const client = { eval: vi.fn().mockResolvedValue([3, 42000]) };
    const before = Date.now();
    const { totalHits, resetTime } = await storeWith(client).increment('user:1');

    expect(totalHits).toBe(3);
    expect(resetTime.getTime()).toBeGreaterThanOrEqual(before + 42000);
    const [script, numKeys, key, windowMs] = client.eval.mock.calls[0];
    expect(script).toMatch(/INCR/);
    expect(script).toMatch(/PEXPIRE/); // the expiry is set by the same script, never left off
    expect([numKeys, key, windowMs]).toEqual([1, 'rl:t:user:1', '60000']);
  });

  it('accepts a client given as a function, looked up on first use', async () => {
    const client = { eval: vi.fn().mockResolvedValue([1, 1000]) };
    const getter = vi.fn(() => client);
    const store = storeWith(getter);
    expect(getter).not.toHaveBeenCalled(); // building the store touches nothing
    await store.increment('k');
    expect(getter).toHaveBeenCalledTimes(1);
  });

  it('FAILS OPEN when Redis errors: counts as a first hit, logs a warning, does not throw', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const client = { eval: vi.fn().mockRejectedValue(new Error('Stream isn\'t writeable')) };
    const store = storeWith(client);

    const result = await store.increment('user:1');
    expect(result.totalHits).toBe(1); // below any limit, so the request passes
    expect(result.resetTime.getTime()).toBeGreaterThan(Date.now());
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/letting requests through/);
  });

  it('logs the outage once per interval, not once per request', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const store = storeWith({ eval: vi.fn().mockRejectedValue(new Error('down')) });
    for (let i = 0; i < 50; i += 1) await store.increment('user:1');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('decrement and resetKey also swallow a Redis failure', async () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const store = storeWith({ decr: vi.fn().mockRejectedValue(new Error('down')), del: vi.fn().mockRejectedValue(new Error('down')) });
    await expect(store.decrement('k')).resolves.toBeUndefined();
    await expect(store.resetKey('k')).resolves.toBeUndefined();
  });
});

describe('RedisRateLimitStore.get (the read of a limit on failures)', () => {
  it('reads the count and the time left without adding to it', async () => {
    const client = { get: vi.fn().mockResolvedValue('7'), pttl: vi.fn().mockResolvedValue(30000), eval: vi.fn() };
    const seen = await storeWith(client).get('ip:1');
    expect(seen.totalHits).toBe(7);
    expect(seen.resetTime.getTime()).toBeGreaterThan(Date.now() + 29000);
    expect(client.eval).not.toHaveBeenCalled();
    expect(client.get).toHaveBeenCalledWith('rl:t:ip:1');
  });

  it('says "nothing counted yet" for a key that does not exist', async () => {
    const client = { get: vi.fn().mockResolvedValue(null), pttl: vi.fn().mockResolvedValue(-2) };
    expect(await storeWith(client).get('ip:2')).toBeUndefined();
  });

  it('fails open when Redis cannot be reached: nothing counted, and a warning', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const client = { get: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')), pttl: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) };
    expect(await storeWith(client).get('ip:3')).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('a failure limit built on a Redis that is down lets the request through at once; on a Redis that never answers, after the wait', async () => {
    const { failureLimit } = require('../src/middleware/authLimits');
    const asked = async (client, waitMs) => {
      vi.spyOn(logger, 'warn').mockImplementation(() => {});
      const limit = failureLimit('resetLink', () => false, 5, waitMs, storeWith(client));
      const start = Date.now();
      const res = Object.assign(new (require('node:events'))(), { statusCode: 200, destroyed: false, closed: false, socket: {}, end() {}, set() {} });
      const error = await new Promise((resolve) => limit({ ip: '10.0.0.9' }, res, resolve));
      res.end();
      return { error, ms: Date.now() - start };
    };
    const down = await asked({ get: () => Promise.reject(new Error('ECONNREFUSED')), pttl: () => Promise.reject(new Error('ECONNREFUSED')) }, 1000);
    expect(down.error).toBeUndefined();
    expect(down.ms).toBeLessThan(500);
    const stuck = await asked({ get: () => new Promise(() => {}), pttl: () => new Promise(() => {}) }, 60);
    expect(stuck.error).toBeUndefined();
    expect(stuck.ms).toBeGreaterThanOrEqual(55);
  });
});

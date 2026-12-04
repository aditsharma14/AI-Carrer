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

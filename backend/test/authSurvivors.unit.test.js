import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const RedisRateLimitStore = require('../src/middleware/redisRateLimitStore');
const logger = require('../src/config/logger');
const { whenAnswered, whenGone, isGone } = require('../src/lib/atAnswer');

// Pieces of the limit store and the end-of-request helpers that the mutation run found nobody checking.
afterEach(() => vi.useRealTimers());
afterEach(() => vi.restoreAllMocks());

describe('the Redis limit store', () => {
  it('starts with a minute as the window, its own prefix "rl:" by default, and asks for per-limiter keys not to be added', () => {
    const store = new RedisRateLimitStore({ client: {} });
    expect(store.windowMs).toBe(60 * 1000);
    expect(store.prefix).toBe('rl:');
    expect(store.localKeys).toBe(false);
    expect(store.key('ip:1')).toBe('rl:ip:1');
    expect(new RedisRateLimitStore().prefix).toBe('rl:');
  });

  it('takes the window from the limiter that owns it, and sends it to the script', async () => {
    const client = { eval: vi.fn().mockResolvedValue([1, 5]) };
    const store = new RedisRateLimitStore({ client });
    store.init({ windowMs: 900000 });
    expect(store.windowMs).toBe(900000);
    await store.increment('k');
    expect(client.eval.mock.calls[0].slice(1)).toEqual([1, 'rl:k', '900000']);
  });

  it('logs a failure again only after 30 seconds, with the error in the log', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const store = new RedisRateLimitStore({ client: { eval: vi.fn().mockRejectedValue(new Error('connection lost')) } });
    store.init({ windowMs: 1000 });
    await store.increment('k');
    expect(warn).toHaveBeenCalledWith('rate limit store unavailable; letting requests through until Redis is back', { error: 'connection lost' });
    vi.advanceTimersByTime(29999);
    await store.increment('k');
    expect(warn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await store.increment('k');
    expect(warn).toHaveBeenCalledTimes(2); // at exactly 30 seconds it logs again
  });

  it('a failed decrement or reset is logged like any other failure, and a working one reaches Redis on the prefixed key', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const down = new RedisRateLimitStore({ client: { decr: vi.fn().mockRejectedValue(new Error('x')), del: vi.fn().mockRejectedValue(new Error('x')) } });
    await down.decrement('k');
    expect(warn).toHaveBeenCalledTimes(1);
    down.lastWarnAt = 0;
    await down.resetKey('k');
    expect(warn).toHaveBeenCalledTimes(2);
    const client = { decr: vi.fn().mockResolvedValue(1), del: vi.fn().mockResolvedValue(1) };
    const up = new RedisRateLimitStore({ client, prefix: 'p:' });
    await up.decrement('k');
    await up.resetKey('k');
    expect(client.decr).toHaveBeenCalledWith('p:k');
    expect(client.del).toHaveBeenCalledWith('p:k');
  });

  it('says "nothing counted" for a missing key, whether Redis answers null or undefined, and a count of zero is a count', async () => {
    for (const none of [null, undefined]) {
      const store = new RedisRateLimitStore({ client: { get: vi.fn().mockResolvedValue(none), pttl: vi.fn().mockResolvedValue(-2) } });
      await expect(store.get('k')).resolves.toBeUndefined();
    }
    const store = new RedisRateLimitStore({ client: { get: vi.fn().mockResolvedValue('0'), pttl: vi.fn().mockResolvedValue(-1) } });
    await expect(store.get('k')).resolves.toMatchObject({ totalHits: 0 });
  });
});

describe('what a request is doing at the end', () => {
  const response = (extra = {}) => Object.assign(new EventEmitter(), { statusCode: 200, end: vi.fn(), destroyed: false, closed: false, socket: { destroyed: false }, ...extra });

  it('runs the answer callback once, with the response, just before the answer is written, however many times end is called', () => {
    const res = response();
    const end = res.end;
    const fn = vi.fn();
    whenAnswered(res, fn);
    expect(fn).not.toHaveBeenCalled();
    res.end('a');
    res.end('b');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(res);
    expect(end).toHaveBeenCalledTimes(2);
    expect(end).toHaveBeenLastCalledWith('b');
  });

  it('still writes the answer when the callback throws', () => {
    const res = response();
    const end = res.end;
    whenAnswered(res, () => { throw new Error('counting failed'); });
    expect(() => res.end('a')).not.toThrow();
    expect(end).toHaveBeenCalledWith('a');
  });

  it('is gone when any one of destroyed, the socket destroyed, or closed says so, and not when none does, also with no socket', () => {
    expect(isGone(response())).toBe(false);
    expect(isGone(response({ destroyed: true }))).toBe(true);
    expect(isGone(response({ socket: { destroyed: true } }))).toBe(true);
    expect(isGone(response({ closed: true }))).toBe(true);
    expect(isGone(response({ socket: null }))).toBe(false);
    expect(isGone(response({ socket: undefined, closed: true }))).toBe(true);
  });

  it('runs the leave callback at once when already gone, and once on close otherwise', () => {
    const gone = vi.fn();
    whenGone(response({ closed: true }), gone);
    expect(gone).toHaveBeenCalledTimes(1);
    const res = response();
    const later = vi.fn();
    whenGone(res, later);
    expect(later).not.toHaveBeenCalled();
    res.emit('close');
    res.emit('close');
    expect(later).toHaveBeenCalledTimes(1);
  });
});

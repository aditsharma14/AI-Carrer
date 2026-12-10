import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { withTimeout, retry, bulkhead, resilient, TimeoutError, CircuitOpenError, BulkheadFullError } = require('../src/lib/resilience');
const { CircuitBreaker } = require('../src/ai/client/circuitBreaker');

const never = () => new Promise(() => {});
const fail = (code = 'E') => Object.assign(new Error(code), { code });

describe('withTimeout', () => {
  it('returns the value, clears its timer, and aborts a call that is too slow', async () => {
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    expect(await withTimeout(async () => 'ok', 1000)).toBe('ok');
    expect(clear).toHaveBeenCalled(); // the 1000 ms timer does not outlive a fast call
    let aborted = false;
    await expect(withTimeout((signal) => { signal.addEventListener('abort', () => (aborted = true)); return never(); }, 20)).rejects.toBeInstanceOf(TimeoutError);
    expect(aborted).toBe(true);
    clear.mockRestore();
  });
});

describe('retry', () => {
  it('retries up to the limit with FULL jitter bounded by the exponential cap, then throws the last error', async () => {
    const waits = [];
    let calls = 0;
    await expect(retry(async () => { calls += 1; throw fail(`n${calls}`); }, { attempts: 4, baseMs: 100, maxMs: 500, sleep: async (ms) => void waits.push(ms), random: () => 0.999 })).rejects.toThrow('n4');
    expect(calls).toBe(4);
    expect(waits).toEqual([99, 199, 399]); // floor(0.999 * min(500, 100 * 2^n)): the cap would bind from the 4th wait on
    const w2 = [];
    await retry(async (n) => { if (n < 3) throw fail(); return 1; }, { attempts: 5, baseMs: 100, maxMs: 250, sleep: async (ms) => void w2.push(ms), random: () => 1 - Number.EPSILON });
    expect(w2.every((ms) => ms <= 250)).toBe(true);
    expect(w2[2]).toBeLessThanOrEqual(250);
  });
  it('does not retry an error shouldRetry refuses, and waits a random time in [0, cap]', async () => {
    let calls = 0;
    await expect(retry(async () => { calls += 1; throw fail('400'); }, { attempts: 5, shouldRetry: (e) => e.code !== '400', sleep: async () => {} })).rejects.toThrow('400');
    expect(calls).toBe(1);
    const waits = [];
    await retry(async (n) => { if (n < 4) throw fail(); }, { attempts: 5, baseMs: 100, maxMs: 1000, sleep: async (ms) => void waits.push(ms) });
    expect(waits.every((ms, i) => ms >= 0 && ms <= Math.min(1000, 100 * 2 ** i))).toBe(true);
  });
});

describe('bulkhead', () => {
  it('refuses the call over the limit at once, and frees the slot when a call ends (even by error)', async () => {
    const b = bulkhead(2);
    let release;
    const gate = new Promise((r) => (release = r));
    const a = b.run(() => gate);
    const c = b.run(() => gate);
    await expect(b.run(async () => 'x')).rejects.toBeInstanceOf(BulkheadFullError);
    expect(b.running).toBe(2);
    release();
    await Promise.all([a, c]);
    expect(b.running).toBe(0);
    await expect(b.run(async () => { throw fail(); })).rejects.toThrow();
    expect(b.running).toBe(0);
    expect(await b.run(async () => 'again')).toBe('again');
  });
});

describe('resilient', () => {
  const quick = { sleep: async () => {} };
  it('opens the breaker after the threshold, then refuses without calling; a trial after the cooldown closes it again', async () => {
    let t = 0;
    const breaker = new CircuitBreaker({ threshold: 3, cooldownMs: 1000, now: () => t });
    let calls = 0;
    let healthy = false;
    const call = resilient(async () => { calls += 1; if (!healthy) throw fail(); return 'ok'; }, { breaker, timeoutMs: 100, ...quick });
    for (let i = 0; i < 3; i++) await expect(call()).rejects.toThrow();
    expect(calls).toBe(3);
    await expect(call()).rejects.toBeInstanceOf(CircuitOpenError);
    expect(calls).toBe(3); // not attempted
    t += 1001;
    healthy = true;
    expect(await call()).toBe('ok');
    expect(breaker.snapshot().state).toBe('closed');
  });

  it('the breaker sees the final outcome: a call that fails once and then succeeds on retry is a success', async () => {
    const breaker = new CircuitBreaker({ threshold: 2 });
    let n = 0;
    const call = resilient(async () => { n += 1; if (n % 2 === 1) throw fail(); return n; }, { breaker, retries: 1, timeoutMs: 100, ...quick });
    for (let i = 0; i < 4; i++) await call();
    expect(breaker.snapshot()).toEqual({ state: 'closed', consecutiveFailures: 0 });
  });

  it('an error that isFailure rejects (a 4xx) is thrown but does not count against the breaker', async () => {
    const breaker = new CircuitBreaker({ threshold: 2 });
    const call = resilient(async () => { throw fail('400'); }, { breaker, timeoutMs: 100, isFailure: (e) => e.code !== '400', ...quick });
    for (let i = 0; i < 5; i++) await expect(call()).rejects.toThrow('400');
    expect(breaker.snapshot().state).toBe('closed');
  });

  it('a hung dependency becomes a TimeoutError that counts as a failure; the call passes its signal and attempt number', async () => {
    const seen = [];
    const call = resilient(async (x, { signal, attempt }) => { seen.push([x, attempt, signal instanceof AbortSignal]); return never(); }, { timeoutMs: 15, retries: 1, breaker: false, ...quick });
    await expect(call('arg')).rejects.toBeInstanceOf(TimeoutError);
    expect(seen).toEqual([['arg', 0, true], ['arg', 1, true]]);
  });

  it('the bulkhead option limits concurrent calls', async () => {
    let release;
    const gate = new Promise((r) => (release = r));
    const call = resilient(() => gate, { bulkhead: 1, breaker: false, timeoutMs: 1000 });
    const first = call();
    await expect(call()).rejects.toBeInstanceOf(BulkheadFullError);
    release();
    await first;
  });
});

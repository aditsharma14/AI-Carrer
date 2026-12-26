import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const redisPath = require.resolve('../src/config/redis');
const guardPath = require.resolve('../src/modules/identity/signInGuard');

// The guard with a stand-in for Redis that records what it is asked and answers what the test says. The real counters, in a real Redis,
// are in test/integration/authLimits.test.js; this covers what the JavaScript around the script decides.
function load(evalImpl) {
  const calls = [];
  const original = require.cache[redisPath];
  require.cache[redisPath] = { id: redisPath, filename: redisPath, loaded: true, exports: { cacheConnection: { eval: async (...args) => (calls.push(args), evalImpl(args)) } } };
  delete require.cache[guardPath];
  const guard = require(guardPath);
  return { guard, calls, restore: () => { if (original) require.cache[redisPath] = original; else delete require.cache[redisPath]; delete require.cache[guardPath]; } };
}
let restore;
afterEach(() => restore?.());

describe('sign-in guard: what it does around the counters', () => {
  it('keys are made from a hash of the typed address: the same for any case or spacing, never containing the address, different per address', () => {
    ({ restore } = load(async () => [0, 0, 0]));
    const { keysFor } = require(guardPath);
    const a = keysFor('Ada@Example.test ', '203.0.113.5');
    expect(keysFor('ada@example.test', '203.0.113.5')).toEqual(a);
    expect(a.join(' ')).not.toMatch(/ada|example|203/i);
    expect(keysFor('ada@example.test', '203.0.113.6')[0]).not.toBe(a[0]);
    expect(keysFor('ada@example.test', '203.0.113.6')[1]).toBe(a[1]); // the account-wide counter ignores the address
    expect(keysFor('ada@example.test', undefined)).toHaveLength(3);
  });

  it('lets an attempt through and says whether the address is known; a correct password is settled as correct, a wrong one is left counted', async () => {
    const { guard, calls, restore: r } = load(async ([script]) => (script.includes('INCR') ? [0, 0, 1] : 1));
    restore = r;
    const { known, settle } = await guard.attempt('a@example.test', '198.51.100.1');
    expect(known).toBe(true);
    await settle('wrong');
    expect(calls).toHaveLength(1); // nothing to take back
    await settle('correct');
    expect(calls[1].slice(-2)).toEqual(['1', String(30 * 24 * 60 * 60 * 1000)]);
    await settle('other');
    expect(calls[2].slice(-2)[0]).toBe('0');
  });

  it('refuses with 429 and Retry-After (rounded up, at least 1 second), and counts nothing more', async () => {
    const { guard, restore: r } = load(async () => [1, 1500, 0]);
    restore = r;
    await expect(guard.attempt('a@example.test', '198.51.100.1')).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED', retryAfterSeconds: 2 });
    r();
    const again = load(async () => [1, 0, 0]);
    restore = again.restore;
    await expect(again.guard.attempt('a@example.test', '198.51.100.1')).rejects.toMatchObject({ retryAfterSeconds: 1 });
  });

  it('fails open when Redis cannot be reached: the attempt goes through, and settling does nothing', async () => {
    const { guard, restore: r } = load(async () => {
      throw new Error('connection refused');
    });
    restore = r;
    const { known, settle } = await guard.attempt('a@example.test', '198.51.100.1');
    expect(known).toBe(false);
    await expect(settle('correct')).resolves.toBeUndefined();
  });

  it('a failure to settle is logged, not thrown (the person is already signed in)', async () => {
    let n = 0;
    const { guard, restore: r } = load(async () => {
      n += 1;
      if (n === 1) return [0, 0, 0];
      throw new Error('gone');
    });
    restore = r;
    const { settle } = await guard.attempt('a@example.test', '198.51.100.1');
    await expect(settle('correct')).resolves.toBeUndefined();
  });

  it('what goes wrong with the counters is written to the log with the reason, and none of it reaches the person', async () => {
    const logger = require('../src/config/logger');
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      let n = 0;
      const { guard, restore: r } = load(async () => {
        n += 1;
        if (n === 1) return [0, 0, 0];
        throw new Error('settle broke');
      });
      restore = r;
      const { settle } = await guard.attempt('a@example.test', '198.51.100.1');
      await settle('correct');
      expect(warn).toHaveBeenLastCalledWith('sign-in guard could not settle an attempt', { error: 'settle broke' });
      await expect(guard.vouchForAddress('a@example.test', '198.51.100.1')).resolves.toBeUndefined();
      expect(warn).toHaveBeenLastCalledWith('sign-in guard could not record a reset', { error: 'settle broke' });
      r();
      const down = load(async () => {
        throw new Error('no redis');
      });
      restore = down.restore;
      await down.guard.attempt('a@example.test', '198.51.100.1');
      expect(warn).toHaveBeenLastCalledWith('sign-in guard unavailable; letting the attempt through', { error: 'no redis' });
    } finally {
      warn.mockRestore();
    }
  });

  it('a reset vouches for the address the person is at now: the known-address key is set for 30 days', async () => {
    const { guard, calls, restore: r } = load(async () => 1);
    restore = r;
    await guard.vouchForAddress('a@example.test', '198.51.100.1');
    expect(calls).toHaveLength(1);
    expect(calls[0].at(-1)).toBe(String(30 * 24 * 60 * 60 * 1000));
    expect(calls[0].slice(2, 5)).toEqual(guard.keysFor('a@example.test', '198.51.100.1'));
  });

  it('a request without an address is counted under the empty address, not refused', async () => {
    const { guard, calls, restore: r } = load(async () => [0, 0, 0]);
    restore = r;
    const res = Object.assign(new EventEmitter(), { statusCode: 200, destroyed: false, closed: false, socket: {}, end() {} });
    await new Promise((resolve) => guard.signInGuard({ body: { email: 'a@example.test' } }, res, resolve));
    expect(calls[0].slice(2, 5)).toEqual(guard.keysFor('a@example.test', ''));
  });

  it('as middleware: passes the verdict on, settles by the status the route answers with, and hands a refusal to the error funnel', async () => {
    const { guard, calls, restore: r } = load(async ([script]) => (script.includes('INCR') ? [0, 0, 1] : 1));
    restore = r;
    const run = async (status) => {
      const res = Object.assign(new EventEmitter(), { statusCode: status, destroyed: false, closed: false, socket: {}, end() {} });
      const req = { body: { email: 'a@example.test' }, ip: '198.51.100.1' };
      await new Promise((resolve) => guard.signInGuard(req, res, resolve));
      expect(req.signIn).toEqual({ known: true });
      res.end(); // the route answers (the guard sees the answer as it is written, also when nobody is left to read it)
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await run(401); // wrong: stays counted
    expect(calls).toHaveLength(1);
    await run(200);
    expect(calls.at(-1).slice(-2)[0]).toBe('1');
    await run(503);
    expect(calls.at(-1).slice(-2)[0]).toBe('0');

    // a client that has left while the attempt was counted: no password is looked at, and the attempt is given back
    const before = calls.length;
    const gone = Object.assign(new EventEmitter(), { statusCode: 200, destroyed: true, closed: true, socket: { destroyed: true }, end() {} });
    let reachedRoute = false;
    await guard.signInGuard({ body: { email: 'a@example.test' }, ip: '198.51.100.1' }, gone, () => (reachedRoute = true));
    expect(reachedRoute).toBe(false);
    expect(calls.length).toBe(before + 2); // counted, then given back
    expect(calls.at(-1).slice(-2)[0]).toBe('0');
    // a client that leaves AFTER the attempt was counted: the answer is still settled when the route has one (a correct password is correct)
    const leaving = Object.assign(new EventEmitter(), { statusCode: 200, destroyed: false, closed: false, socket: {}, end() {} });
    await new Promise((resolve) => guard.signInGuard({ body: { email: 'a@example.test' }, ip: '198.51.100.1' }, leaving, resolve));
    Object.assign(leaving, { destroyed: true });
    leaving.emit('close');
    leaving.end();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(calls.at(-1).slice(-2)[0]).toBe('1');

    const refusing = load(async () => [1, 5000, 0]);
    restore = refusing.restore;
    const error = await new Promise((resolve) => refusing.guard.signInGuard({ body: { email: 'a@example.test' }, ip: '1.1.1.1' }, new EventEmitter(), resolve));
    expect(error).toMatchObject({ statusCode: 429, retryAfterSeconds: 5 });
  });
});

describe('refresh limit: which counter a refresh is put on', () => {
  const { sessionOf, refreshLimit } = require('../src/middleware/authLimits');
  const env = require('../src/config/env');
  const sign = (payload, options) => jwt.sign(payload, env.jwt.refreshSecret, { algorithm: 'HS256', ...options });
  const cookieOf = (token) => ({ cookies: { refreshToken: token } });

  it('names the session of a token that verifies, and nothing for anything else', () => {
    expect(sessionOf(cookieOf(sign({ sub: 'u1', sid: 'session-1' })))).toBe('session-1');
    expect(sessionOf(cookieOf(sign({ sub: 'u1' })))).toBeNull(); // no session in it
    expect(sessionOf(cookieOf(sign({ sub: 'u1', sid: 'x' }, { expiresIn: -10 })))).toBeNull(); // expired
    expect(sessionOf(cookieOf(jwt.sign({ sid: 'x' }, 'some-other-secret')))).toBeNull(); // not ours
    expect(sessionOf(cookieOf('garbage'))).toBeNull();
    expect(sessionOf(cookieOf(12345))).toBeNull();
    expect(sessionOf({ cookies: {} })).toBeNull();
    expect(sessionOf({})).toBeNull();
  });

  it('is one handler that names both limits it can apply, for the route policy and the public-route table', () => {
    expect(refreshLimit().rateTier).toBe('refresh');
    expect(refreshLimit().rateTiers).toEqual(['refresh', 'refreshIp']);
  });
});

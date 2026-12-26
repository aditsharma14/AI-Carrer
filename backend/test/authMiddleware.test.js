import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const authenticate = require('../src/middleware/auth.middleware');
const sessionRepository = require('../src/modules/identity/session.repository');
const sessionCache = require('../src/modules/identity/sessionCache');

const sign = (payload, opts = {}) => jwt.sign(payload, env.jwt.accessSecret, { algorithm: 'HS256', expiresIn: '5m', ...opts });
const run = async (authorization) => {
  const req = { headers: authorization === undefined ? {} : { authorization } };
  const next = vi.fn();
  await authenticate(req, {}, next);
  return { req, next, err: next.mock.calls[0]?.[0] };
};
const active = { userId: 'u1', revokedAt: null };

beforeEach(() => {
  sessionCache.setTtlMs(0);
  vi.spyOn(sessionRepository, 'findById').mockResolvedValue(active);
});
afterEach(() => { vi.restoreAllMocks(); sessionCache.setTtlMs(0); });

describe('authenticate', () => {
  it('is flagged for the route policy test', () => {
    expect(authenticate.isAuthenticate).toBe(true);
  });

  it.each([
    ['no header', undefined],
    ['empty header', ''],
    ['wrong scheme', 'Basic abc'],
    ['lowercase scheme', 'bearer abc'],
    ['scheme without token', 'Bearer'],
    ['scheme with empty token', 'Bearer '],
  ])('401 for %s', async (_n, header) => {
    const { err, next } = await run(header);
    expect(next).toHaveBeenCalledTimes(1);
    expect(err).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Missing or malformed Authorization header' });
  });

  it('401 for a garbage token, an expired token and a token signed with another secret', async () => {
    for (const token of ['not.a.jwt', sign({ sub: 'u1', sid: 's1' }, { expiresIn: -10 }), jwt.sign({ sub: 'u1', sid: 's1' }, 'another-secret')]) {
      const { err } = await run(`Bearer ${token}`);
      expect(err).toMatchObject({ statusCode: 401, message: 'Invalid or expired access token' });
    }
    expect(sessionRepository.findById).not.toHaveBeenCalled();
  });

  it('the algorithm is pinned: an HS512 token with the right secret is refused', async () => {
    const { err } = await run(`Bearer ${sign({ sub: 'u1', sid: 's1' }, { algorithm: 'HS512' })}`);
    expect(err).toMatchObject({ statusCode: 401, message: 'Invalid or expired access token' });
  });

  it('a validly signed string (not a token this app issues) is refused without reading the session', async () => {
    const { err } = await run(`Bearer ${jwt.sign('sid-looking-text', env.jwt.accessSecret, { algorithm: 'HS256' })}`);
    expect(err).toMatchObject({ statusCode: 401, message: 'Invalid or expired access token' });
    expect(sessionRepository.findById).not.toHaveBeenCalled();
  });

  it('a token with no session id is refused without reading the session', async () => {
    const { err } = await run(`Bearer ${sign({ sub: 'u1' })}`);
    expect(err).toMatchObject({ statusCode: 401, message: 'Invalid or expired access token' });
    expect(sessionRepository.findById).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing session', null],
    ['a revoked session', { userId: 'u1', revokedAt: new Date() }],
    ['a session of another user', { userId: 'someone-else', revokedAt: null }],
  ])('401 for %s', async (_n, session) => {
    sessionRepository.findById.mockResolvedValue(session);
    const { err, req } = await run(`Bearer ${sign({ sub: 'u1', sid: 's1' })}`);
    expect(err).toMatchObject({ statusCode: 401, message: 'This session has ended; please sign in again' });
    expect(req.user).toBeUndefined();
    expect(sessionRepository.findById).toHaveBeenCalledWith('s1');
  });

  it('accepts a valid token for an active session: sets req.user and calls next with no error', async () => {
    const { err, req, next } = await run(`Bearer ${sign({ sub: 'u1', sid: 's1' })}`);
    expect(err).toBeUndefined();
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toEqual({ id: 'u1', sessionId: 's1' });
  });

  it('compares the session user to the token subject as strings', async () => {
    sessionRepository.findById.mockResolvedValue({ userId: { toString: () => 'u1' }, revokedAt: null });
    expect((await run(`Bearer ${sign({ sub: 'u1', sid: 's1' })}`)).err).toBeUndefined();
  });

  it('caches an active session: the second request does not read it again, and only active is cached', async () => {
    sessionCache.setTtlMs(5000);
    const header = `Bearer ${sign({ sub: 'u1', sid: 's-cache' })}`;
    await run(header);
    await run(header);
    expect(sessionRepository.findById).toHaveBeenCalledTimes(1);
    sessionRepository.findById.mockResolvedValue(null);
    await run(`Bearer ${sign({ sub: 'u1', sid: 's-revoked' })}`);
    await run(`Bearer ${sign({ sub: 'u1', sid: 's-revoked' })}`);
    expect(sessionRepository.findById).toHaveBeenCalledTimes(3); // a refused session is never cached
  });

  it('a repository failure is passed on as the error itself, not as a 401', async () => {
    const boom = new Error('db down');
    sessionRepository.findById.mockRejectedValue(boom);
    const { err } = await run(`Bearer ${sign({ sub: 'u1', sid: 's1' })}`);
    expect(err).toBe(boom);
  });
});

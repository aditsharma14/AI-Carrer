import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

const require = createRequire(import.meta.url);
const express = require('express');
const rateLimitTier = require('../src/middleware/rateLimit.middleware');
const { TIERS } = rateLimitTier;

let server;
afterEach(() => server?.close());
// Builds an app where a test sets the caller (tenant/user) from request headers, then applies the limiter.
async function serve(limiter) {
  const app = express();
  app.use((req, res, next) => {
    if (req.headers['x-org']) req.tenant = { id: req.headers['x-org'] };
    if (req.headers['x-user']) req.user = { id: req.headers['x-user'] };
    next();
  });
  app.use(limiter);
  app.get('/', (req, res) => res.json({ ok: true }));
  app.use((req, _res, next) => { req.requestId = 'req-rl-1'; next(); });
  app.use(require('../src/middleware/error.middleware')); // the one error shape (R-20)
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  return (headers = {}) => fetch(`http://127.0.0.1:${server.address().port}/`, { headers });
}

describe('tiers', () => {
  it('have these windows and limits', () => {
    expect(TIERS.aiHeavy).toEqual({ windowMs: 60000, limit: 10 });
    expect(TIERS.general).toEqual({ windowMs: 60000, limit: 120 });
    expect(TIERS.auth.windowMs).toBe(15 * 60 * 1000);
    expect(TIERS.ip.windowMs).toBe(60000);
    expect(TIERS.auth.limit).toBeGreaterThan(0);
    expect(TIERS.ip.limit).toBeGreaterThan(TIERS.general.limit);
  });
  it('records its tier, and an unknown tier name becomes general', () => {
    expect(rateLimitTier('aiHeavy').rateTier).toBe('aiHeavy');
    expect(rateLimitTier('nonsense').rateTier).toBe('general');
  });
});

describe('limiting', () => {
  it('allows the limit, then 429 with the RATE_LIMITED body and rate-limit headers', async () => {
    const get = await serve(rateLimitTier('general', { limit: 2 }));
    const h = { 'x-org': 'o1', 'x-user': 'u1' };
    expect((await get(h)).status).toBe(200);
    const second = await get(h);
    expect(second.status).toBe(200);
    expect(second.headers.get('ratelimit-policy') || second.headers.get('ratelimit')).toBeTruthy(); // standard headers on
    expect(second.headers.get('x-ratelimit-limit')).toBeNull(); // legacy headers off
    const third = await get(h);
    expect(third.status).toBe(429);
    expect(await third.json()).toMatchObject({ code: 'RATE_LIMITED', message: 'Too many requests, please slow down.' });
    expect(third.headers.get('retry-after')).toBeTruthy();
  });

  it('keys by tenant AND user: other users and other tenants have their own budget', async () => {
    const get = await serve(rateLimitTier('general', { limit: 1 }));
    expect((await get({ 'x-org': 'o1', 'x-user': 'u1' })).status).toBe(200);
    expect((await get({ 'x-org': 'o1', 'x-user': 'u1' })).status).toBe(429);
    expect((await get({ 'x-org': 'o1', 'x-user': 'u2' })).status).toBe(200); // same org, other user
    expect((await get({ 'x-org': 'o2', 'x-user': 'u1' })).status).toBe(200); // other org, same user
  });

  it('a caller with a user but no tenant is keyed by the user, separately from the org-scoped key', async () => {
    const get = await serve(rateLimitTier('general', { limit: 1 }));
    expect((await get({ 'x-user': 'u1' })).status).toBe(200);
    expect((await get({ 'x-user': 'u1' })).status).toBe(429);
    expect((await get({ 'x-org': 'o1', 'x-user': 'u1' })).status).toBe(200);
  });

  it('an anonymous caller is keyed by address: one address shares a budget', async () => {
    const get = await serve(rateLimitTier('general', { limit: 1 }));
    expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(429);
  });
});

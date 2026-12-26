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
  it('counts what the caller says was a failure when it gives requestWasSuccessful', async () => {
    const env = require('../src/config/env');
    const before = env.rateLimit.store;
    env.rateLimit.store = 'memory';
    try {
    const successes = await serve(rateLimitTier('general', { limit: 1, skipSuccessfulRequests: true, requestWasSuccessful: () => true }));
    for (let i = 0; i < 3; i++) expect((await successes({ 'x-org': 'o9', 'x-user': 'u9' })).status).toBe(200); // all "successful": none counted
    server.close();
    const failures = await serve(rateLimitTier('general', { limit: 1, skipSuccessfulRequests: true, requestWasSuccessful: () => false }));
    expect((await failures({ 'x-org': 'o9', 'x-user': 'u9' })).status).toBe(200);
    expect((await failures({ 'x-org': 'o9', 'x-user': 'u9' })).status).toBe(429);
    } finally {
      env.rateLimit.store = before;
    }
  });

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

describe('keys and stores (mutation survivors of the nightly run, each pinned by name)', () => {
  it('two different users with no tenant, from one address, each get their own budget', async () => {
    const get = await serve(rateLimitTier('general', { limit: 1 }));
    expect((await get({ 'x-user': 'u1' })).status).toBe(200);
    expect((await get({ 'x-user': 'u2' })).status).toBe(200); // the IP fallback would have shared one bucket
    expect((await get({ 'x-user': 'u1' })).status).toBe(429);
    expect((await get({ 'x-user': 'u2' })).status).toBe(429);
  });

  it('the key a user-only caller is counted under names the user', async () => {
    const seen = [];
    const store = { init() {}, async increment(key) { seen.push(key); return { totalHits: 1, resetTime: new Date(Date.now() + 1000) }; }, async decrement() {}, async resetKey() {} };
    const get = await serve(rateLimitTier('general', { store }));
    await get({ 'x-user': 'u7' });
    await get({ 'x-org': 'o3', 'x-user': 'u7' });
    expect(seen).toEqual(['user:u7', 'org:o3:user:u7']);
  });

  it('a store passed in is the store used (not replaced by the default one)', async () => {
    let calls = 0;
    const store = { init() {}, async increment() { calls += 1; return { totalHits: 1, resetTime: new Date(Date.now() + 1000) }; }, async decrement() {}, async resetKey() {} };
    const get = await serve(rateLimitTier('general', { store }));
    await get({ 'x-user': 'u1' });
    expect(calls).toBe(1);
  });

  describe('buildStore', () => {
    const env = require('../src/config/env');
    const RedisRateLimitStore = require('../src/middleware/redisRateLimitStore');
    const redisModulePath = require.resolve('../src/config/redis');
    let before;
    afterEach(() => {
      env.rateLimit.store = before;
      delete require.cache[redisModulePath];
    });

    it('is undefined when the store is memory, so express-rate-limit keeps its own', () => {
      before = env.rateLimit.store;
      env.rateLimit.store = 'memory';
      expect(rateLimitTier.buildStore('auth')).toBeUndefined();
    });

    it('is a Redis store with a prefix per tier, whose client is the shared cache connection, looked up on first use', () => {
      before = env.rateLimit.store;
      env.rateLimit.store = 'redis';
      const sentinel = { sentinel: true };
      require.cache[redisModulePath] = { id: redisModulePath, filename: redisModulePath, loaded: true, exports: { cacheConnection: sentinel } };
      const store = rateLimitTier.buildStore('aiHeavy');
      expect(store).toBeInstanceOf(RedisRateLimitStore);
      expect(store.prefix).toBe('rl:aiHeavy:');
      expect(store.clientOrGetter()).toBe(sentinel);
      expect(rateLimitTier.buildStore('auth').prefix).toBe('rl:auth:');
    });
  });
});

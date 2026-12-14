import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const express = require('express');
const rateLimitTier = require('../../src/middleware/rateLimit.middleware');
const errorHandler = require('../../src/middleware/error.middleware');
const RedisRateLimitStore = require('../../src/middleware/redisRateLimitStore');
const { cacheConnection } = require('../../src/config/redis');

// SEC-05. Several API instances must share one limit. Each "instance" here is its own
// Express app with its OWN limiter and store object, listening on its own port; the only
// thing they have in common is the real Redis. If counters were per process, each instance
// would allow the full limit and the totals below would not add up.
const LIMIT = 5;
const run = crypto.randomUUID(); // keys of this run cannot collide with another run's

function startInstance() {
  const app = express();
  // Stand-in for authenticate() + resolveTenant(): who is calling, from headers.
  app.use((req, res, next) => {
    if (req.headers['x-user']) req.user = { id: req.headers['x-user'] };
    if (req.headers['x-tenant']) req.tenant = { id: req.headers['x-tenant'] };
    next();
  });
  const store = new RedisRateLimitStore({ client: () => cacheConnection, prefix: `rl:test:${run}:` });
  app.use(rateLimitTier('general', { limit: LIMIT, store }));
  app.get('/ping', (req, res) => res.json({ ok: true }));
  app.use(errorHandler); // the 429 is an ApiError now, answered by the one error funnel
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

const hit = async (instance, headers = {}) => (await fetch(`${instance.url}/ping`, { headers })).status;

describe('rate limits are shared across API instances (SEC-05)', () => {
  let a;
  let b;
  beforeAll(async () => {
    // The cache connection connects lazily and, by design, refuses commands until it is
    // ready (the limiter then fails open). Wait for it so the first requests are counted.
    for (let i = 0; i < 100 && cacheConnection.status !== 'ready'; i += 1) {
      if (cacheConnection.status === 'wait') cacheConnection.connect().catch(() => {});
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(cacheConnection.status).toBe('ready');
    a = await startInstance();
    b = await startInstance();
  });
  afterAll(async () => {
    await Promise.all([a, b].map((i) => new Promise((r) => i.server.close(r))));
  });

  it('the budget is one for both instances: requests split between them run out together', async () => {
    const headers = { 'x-user': 'u-shared', 'x-tenant': 't-1' };
    const statuses = [];
    for (let i = 0; i < LIMIT; i += 1) statuses.push(await hit(i % 2 === 0 ? a : b, headers));
    expect(statuses).toEqual(Array(LIMIT).fill(200)); // 3 on one, 2 on the other: all within the limit

    // Neither instance has seen more than 3 requests, yet both now refuse.
    expect(await hit(a, headers)).toBe(429);
    expect(await hit(b, headers)).toBe(429);
  });

  it('is keyed by tenant + user: another user, or the same user in another tenant, has their own budget', async () => {
    for (let i = 0; i < LIMIT; i += 1) await hit(a, { 'x-user': 'u-1', 'x-tenant': 't-x' });
    expect(await hit(b, { 'x-user': 'u-1', 'x-tenant': 't-x' })).toBe(429);

    expect(await hit(b, { 'x-user': 'u-2', 'x-tenant': 't-x' })).toBe(200); // other user
    expect(await hit(b, { 'x-user': 'u-1', 'x-tenant': 't-y' })).toBe(200); // same user, other organization
  });

  it('keeps the counter in Redis with an expiry, so it cannot outlive its window', async () => {
    await hit(a, { 'x-user': 'u-ttl', 'x-tenant': 't-ttl' });
    const keys = await cacheConnection.keys(`rl:test:${run}:org:t-ttl:user:u-ttl`);
    expect(keys).toHaveLength(1);
    const ttl = await cacheConnection.pttl(keys[0]);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60000);
  });

  it('answers 429 with the standard body and a Retry-After', async () => {
    const headers = { 'x-user': 'u-429', 'x-tenant': 't-429' };
    for (let i = 0; i < LIMIT; i += 1) await hit(a, headers);
    const res = await fetch(`${b.url}/ping`, { headers });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

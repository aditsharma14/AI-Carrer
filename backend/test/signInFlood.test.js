import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

const require = createRequire(import.meta.url);
const express = require('express');
const rateLimitTier = require('../src/middleware/rateLimit.middleware');

// A sign-in route made of the two parts this is about: the 'auth' rate limit (keyed by address) in front of
// the password check, whose waiting line is small here. The real limit (20 per 15 minutes) and the real
// error handler are used. Addresses come from X-Forwarded-For, as behind a proxy ('trust proxy' on).
let server;
let passwordHash;
afterEach(() => server?.close());

const HASH = '$2b$10$1P.GTD2focBYb2/HRv/JXuiGYlaWAntlQ9injc28KVSjFmBNbP3Ge'; // 'Old-Pass-123!' at cost 10: slow enough that a burst of requests really queues, quick enough for a test

async function serve() {
  process.env.PASSWORD_HASH_CONCURRENCY = '1';
  process.env.PASSWORD_HASH_QUEUE = '2';
  const modulePath = require.resolve('../src/modules/identity/passwordHash');
  delete require.cache[modulePath];
  passwordHash = require(modulePath);
  delete process.env.PASSWORD_HASH_CONCURRENCY;
  delete process.env.PASSWORD_HASH_QUEUE;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use((req, _res, next) => { req.requestId = 'req-flood'; next(); });
  app.post('/login', rateLimitTier('auth', { store: undefined }), async (req, res, next) => {
    try {
      const ok = await passwordHash.compare(req.body.password, HASH);
      res.status(ok ? 200 : 401).json({ ok });
    } catch (error) {
      next(error);
    }
  });
  app.use(require('../src/middleware/error.middleware'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  return (ip, password) =>
    new Promise((resolve) => {
      const body = JSON.stringify({ password });
      const req = http.request({ port, path: '/login', method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'content-length': Buffer.byteLength(body) } }, (res) => {
        let text = '';
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode, retryAfter: res.headers['retry-after'], body: JSON.parse(text) }));
      });
      req.end(body);
    });
}

describe('a flood of wrong passwords', () => {
  it('from one address is stopped by the rate limit after 20 attempts, and does not touch another address', async () => {
    const signIn = await serve();
    const statuses = [];
    for (let i = 0; i < 22; i += 1) statuses.push((await signIn('203.0.113.9', 'wrong-password')).status);
    expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
    expect((await signIn('198.51.100.7', 'Old-Pass-123!')).status).toBe(200); // someone else is not locked out
  });

  it('from many addresses fills the line, is answered 503 with Retry-After, and the line recovers for everyone', async () => {
    const signIn = await serve();
    const flood = await Promise.all(Array.from({ length: 12 }, (_, i) => signIn(`192.0.2.${i + 1}`, 'wrong-password')));
    const refused = flood.filter((r) => r.status === 503);
    expect(flood.filter((r) => r.status === 401)).toHaveLength(3); // 1 running + 2 waiting
    expect(refused).toHaveLength(9);
    for (const r of refused) {
      expect(r.retryAfter).toBe('3');
      expect(r.body).toMatchObject({ code: 'BUSY', requestId: 'req-flood' });
    }
    // after the flood, an honest sign-in from a new address goes through, and wrong ones are 401 again, not 503
    expect((await signIn('198.51.100.7', 'Old-Pass-123!')).status).toBe(200);
    expect((await signIn('198.51.100.8', 'nope')).status).toBe(401);
  });
});

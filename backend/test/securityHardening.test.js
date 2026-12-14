import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// R5. The real Express app on an ephemeral port: headers, CORS, body limit. (No database is touched: these routes answer before one.)
let server;
let base;
beforeAll(async () => {
  process.env.CLIENT_ORIGIN = 'https://app.example.test';
  const app = require('../src/app');
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

describe('security headers on the API (helmet)', () => {
  it.each(['/health', '/api/v1/no-such-route'])('are set on %s, including the 404', async (p) => {
    const res = await fetch(base + p);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(res.headers.get('strict-transport-security')).toMatch(/max-age=\d+/);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });
});

describe('CORS', () => {
  it('answers the configured origin with credentials allowed, never a wildcard', async () => {
    const res = await fetch(`${base}/health`, { headers: { Origin: 'https://app.example.test' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('https://app.example.test');
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
  });
  it('does not echo another origin back', async () => {
    const res = await fetch(`${base}/health`, { headers: { Origin: 'https://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
    expect(res.headers.get('access-control-allow-origin')).not.toBe('*');
  });
  it('a preflight from another origin is not granted', async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    expect(res.headers.get('access-control-allow-origin')).not.toBe('https://evil.example');
  });
});

describe('request size limit', () => {
  const post = (bytes) => fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.test', password: 'x'.repeat(bytes) }) });
  it('rejects a JSON body over the limit with 413 before any route runs', async () => {
    const res = await post(200 * 1024);
    expect(res.status).toBe(413);
    expect((await res.json()).code).toBe('PAYLOAD_TOO_LARGE');
  });
  it('answers malformed JSON with 400, not 500', async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email": ' });
    expect(res.status).toBe(400);
  });
});

describe('slow-client limits', () => {
  const { LIMITS, JSON_BODY_LIMIT, applyServerLimits } = require('../src/lib/serverLimits');
  it('applies tighter-than-default timeouts to a server', () => {
    const s = applyServerLimits(http.createServer());
    expect(s.headersTimeout).toBe(LIMITS.headersTimeoutMs);
    expect(s.requestTimeout).toBe(LIMITS.requestTimeoutMs);
    expect(s.requestTimeout).toBeLessThan(300_000); // Node's default
    expect(s.keepAliveTimeout).toBeGreaterThan(60_000);
    expect(JSON_BODY_LIMIT).toBe('100kb');
  });
  it('closes a connection that never finishes its headers (slowloris)', async () => {
    const s = applyServerLimits(http.createServer(), { headersTimeoutMs: 300, requestTimeoutMs: 1000, keepAliveTimeoutMs: 1000 });
    s.connectionsCheckingInterval = 50;
    await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
    const closedAfter = await new Promise((resolve) => {
      const started = Date.now();
      const sock = net.connect(s.address().port, '127.0.0.1', () => sock.write('GET / HTTP/1.1\r\nHost: x\r\n')); // headers never end
      sock.on('data', () => {});
      sock.on('close', () => resolve(Date.now() - started));
      sock.on('error', () => {});
    });
    await new Promise((resolve) => s.close(resolve));
    expect(closedAfter).toBeLessThan(5000);
  });
});

describe('refresh cookie flags', () => {
  it('declares httpOnly, SameSite and an auth-only path; Secure in production', () => {
    const src = require('node:fs').readFileSync(require.resolve('../src/modules/identity/identity.controller.js'), 'utf8');
    expect(src).toMatch(/httpOnly: true/);
    expect(src).toMatch(/secure: env\.nodeEnv === 'production'/);
    expect(src).toMatch(/sameSite: env\.cookie\.sameSite/);
    expect(src).toMatch(/path: env\.cookie\.path/);
  });
  it('the default cookie path is the auth routes only', () => {
    expect(require('../src/config/env').cookie.path).toBe('/api/v1/auth');
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// SERVE_FRONTEND_FROM_API against the REAL Express app (src/app.js), not a copy of its middleware order.
const require = createRequire(import.meta.url);
const INDEX = '<!doctype html><title>spa-index</title>';
let dir;
let server;
let base;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fe-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), INDEX);
  fs.writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  process.env.SERVE_FRONTEND_FROM_API = 'true';
  process.env.FRONTEND_DIST_DIR = dir;
  const app = require('../src/app');
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  delete process.env.SERVE_FRONTEND_FROM_API;
  delete process.env.FRONTEND_DIST_DIR;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('API serving the frontend', () => {
  it('serves index.html at / and for a client-side route, with the frontend security headers and no caching', async () => {
    for (const p of ['/', '/jobs/42', '/dashboard/settings']) {
      const r = await fetch(base + p);
      expect(r.status).toBe(200);
      expect(await r.text()).toBe(INDEX);
      expect(r.headers.get('cache-control')).toBe('no-cache');
      expect(r.headers.get('content-security-policy')).toContain("connect-src 'self';");
      expect(r.headers.get('x-frame-options')).toBe('DENY');
    }
  });

  it('serves a real asset as itself, cached for good, not as index.html', async () => {
    const r = await fetch(`${base}/assets/app-abc123.js`);
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('console.log(1)');
    expect(r.headers.get('cache-control')).toMatch(/immutable/);
  });

  it('API routes win over the fallback', async () => {
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok' });
    const me = await fetch(`${base}/api/v1/auth/me`); // a real API route: it must answer as the API (401 JSON), never as HTML
    expect(me.headers.get('content-type')).toMatch(/json/);
    expect(me.status).not.toBe(200);
  });

  it('an unknown /api/* path is a JSON 404, not index.html', async () => {
    for (const p of ['/api/v1/nope', '/api/nope', '/api', '/api/']) {
      const r = await fetch(base + p);
      expect(r.status).toBe(404);
      expect(r.headers.get('content-type')).toMatch(/json/);
      const text = await r.text();
      expect(text).not.toContain('spa-index');
      expect(JSON.parse(text).error?.code ?? JSON.parse(text).code).toBe('NOT_FOUND');
    }
  });

  it('a 404 still carries the first-pass (IP) rate-limit headers that docs/FIRST_DEPLOY_CHECK.md tells the owner to read', async () => {
    const r = await fetch(`${base}/api/v1/nope`);
    expect(r.headers.get('ratelimit-limit')).toBe('3000');
    expect(Number(r.headers.get('ratelimit-remaining'))).toBeLessThan(3000);
  });

  it('a missing file is a 404, not index.html, and non-GET methods never get the fallback', async () => {
    const missing = await fetch(`${base}/assets/gone.js`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).not.toContain('spa-index');
    const post = await fetch(`${base}/jobs/42`, { method: 'POST' });
    expect(post.status).toBe(404);
  });

  it('cannot read outside the directory', async () => {
    const r = await fetch(`${base}/..%2f..%2fpackage.json`);
    expect(await r.text()).not.toContain('"name"');
  });
});

describe('createFrontend', () => {
  it('refuses to start when the build is missing, rather than serving 404 for every page', () => {
    const { createFrontend } = require('../src/lib/frontendFromApi');
    expect(() => createFrontend(path.join(dir, 'does-not-exist'))).toThrow(/does not exist/);
  });
});

// Phase 2: the demo routes over real HTTP (a small Express app around the real router, guard and error handler; the database calls are
// replaced by spies). GET /demo/accounts and POST /demo/login are named here so the route-coverage matrix sees them.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express');
const cookieParser = require('cookie-parser');
const env = require('../src/config/env');
const userRepository = require('../src/modules/identity/user.repository');
const identityTokens = require('../src/modules/identity/identityTokens');
const auditService = require('../src/modules/audit/audit.service');
const errorHandler = require('../src/middleware/error.middleware');
const demoRoutes = require('../src/modules/demo/demo.routes');
const demoGuard = require('../src/modules/demo/demoGuard.middleware');
const { DEMO_ACCOUNTS } = require('../src/modules/demo/demoData');

let server;
let base;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1', demoGuard);
  app.use('/api/v1', demoRoutes);
  app.delete('/api/v1/users/me', (req, res) => res.status(204).end()); // stands for the real route the guard sits in front of
  app.use(errorHandler);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
afterEach(() => { env.demo.enabled = false; env.demo.password = ''; vi.restoreAllMocks(); });

const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('demo routes', () => {
  it('GET /demo/accounts and POST /demo/login are 404 when DEMO_MODE is off', async () => {
    expect((await fetch(`${base}/demo/accounts`)).status).toBe(404);
    expect((await post('/demo/login', { account: 'seeker' })).status).toBe(404);
  });

  it('GET /demo/accounts lists the buttons, without emails or hashes, when demo mode is on', async () => {
    env.demo.enabled = true;
    env.demo.password = 'demo-password-123';
    const res = await fetch(`${base}/demo/accounts`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.accounts.map((a) => a.key)).toEqual(DEMO_ACCOUNTS.map((a) => a.key));
    expect(JSON.stringify(body)).not.toMatch(/@|hash|demo-password/i);
  });

  it('POST /demo/login sets the refresh cookie (httpOnly) and keeps the refresh token out of the body', async () => {
    env.demo.enabled = true;
    env.demo.password = 'demo-password-123';
    const seeker = DEMO_ACCOUNTS.find((a) => a.key === 'seeker');
    vi.spyOn(userRepository, 'findByEmail').mockImplementation(async (email) => (email === seeker.email ? { _id: 'u1', name: seeker.name, email, emailVerifiedAt: new Date() } : null));
    vi.spyOn(identityTokens, 'startSession').mockResolvedValue({ accessToken: 'access-1', refreshToken: 'refresh-1' });
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    const res = await post('/demo/login', { account: 'seeker' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.accessToken).toBe('access-1');
    expect(body.refreshToken).toBeUndefined();
    expect(body.user.email).toBe(seeker.email);
    const cookie = res.headers.get('set-cookie');
    expect(cookie).toMatch(/^refreshToken=refresh-1/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(record).toHaveBeenCalledWith(null, 'u1', 'demo.login', expect.objectContaining({ metadata: { account: 'seeker' } }));
  });

  it('POST /demo/login: an unknown account is 404 and an unexpected field is 400', async () => {
    env.demo.enabled = true;
    env.demo.password = 'demo-password-123';
    expect((await post('/demo/login', { account: 'root' })).status).toBe(404);
    expect((await post('/demo/login', { account: 'seeker', role: 'org_admin' })).status).toBe(400);
    expect((await post('/demo/login', {})).status).toBe(400);
  });

  it('the guard answers 403 DEMO_MODE in front of a real mutating route, and only while demo mode is on', async () => {
    expect((await fetch(`${base}/users/me`, { method: 'DELETE' })).status).toBe(204);
    env.demo.enabled = true;
    const res = await fetch(`${base}/users/me`, { method: 'DELETE' });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('DEMO_MODE');
  });
});

import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express');

// R7. Every mutating route is audited: by the services' own events where they exist, and by middleware/auditMutations.js otherwise.

function mutatingRoutes() {
  const found = [];
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          if (['post', 'put', 'patch', 'delete'].includes(method)) found.push({ method: method.toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((l) => l.handle) });
        }
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(require('../src/routes').stack);
  return found;
}

// Mutating routes with no bearer token, so the generic request audit has no actor to attribute. Each is either audited by its service
// (the action name must exist in src/) or exempt with a reason; the list is checked both ways.
const PUBLIC_ROUTES = {
  'POST /auth/signup': { action: 'auth.signup' },
  'POST /auth/login': { action: 'auth.login' },
  'POST /demo/login': { action: 'demo.login' },
  'POST /auth/forgot-password': { action: 'auth.password_reset_requested' },
  'POST /auth/reset-password': { action: 'auth.password_reset' },
  'POST /auth/verify-email': { action: 'auth.email_verified' },
  'POST /auth/confirm-email-change': { action: 'auth.email_changed' },
  'POST /auth/invitation': { exempt: 'reads what a signup link was sent for and changes nothing; the link is spent, and audited, only by POST /auth/signup' },
  'POST /auth/refresh': { exempt: 'authenticated by the refresh cookie; each rotation is recorded in the session family, and a sign-in is already audited as auth.login' },
};

describe('route coverage (R7)', () => {
  const routes = mutatingRoutes();
  const key = (r) => `${r.method} ${r.path}`;

  it('finds the mutating routes', () => {
    expect(routes.length).toBeGreaterThanOrEqual(30);
  });

  it('every mutating route is authenticated (so the request audit applies) or listed with a reason', () => {
    const uncovered = routes.filter((r) => !r.handlers.some((h) => h.isAuthenticate) && !(key(r) in PUBLIC_ROUTES)).map(key);
    expect(uncovered, 'mutating routes that no audit event can be attributed to').toEqual([]);
  });

  it('the exemption list holds only real, unauthenticated routes', () => {
    for (const [k] of Object.entries(PUBLIC_ROUTES)) {
      const route = routes.find((r) => key(r) === k);
      expect(route, `${k} is listed but is not a route`).toBeTruthy();
      expect(route.handlers.some((h) => h.isAuthenticate), `${k} is authenticated, so it does not need an exemption`).toBe(false);
    }
  });

  it('a public route is audited by its service: the action name exists where the service records it', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const source = walk(path.resolve(__dirname, '../src/modules')).filter((f) => f.endsWith('.service.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    for (const [k, v] of Object.entries(PUBLIC_ROUTES)) {
      if (v.exempt) expect(v.exempt.length, k).toBeGreaterThan(20);
      else expect(source, `${k} claims ${v.action}`).toMatch(new RegExp(`record\\([^)]*'${v.action.replace('.', '\\.')}'`));
    }
  });

  it('the middleware is mounted on the API, ahead of the routes', () => {
    const app = require('../src/app');
    const names = app.router.stack.map((l) => l.handle.name || l.name);
    expect(names.indexOf('auditMutations')).toBeGreaterThan(-1);
    expect(names.indexOf('auditMutations')).toBeLessThan(names.findIndex((n, i) => n === 'router' && i > names.indexOf('auditMutations') - 1 && app.router.stack[i].matchers?.[0]?.('/api/v1/x')));
  });
});

describe('what the middleware records (R7)', () => {
  const auditService = require('../src/modules/audit/audit.service');
  const { runWithRequestId, markAudited } = require('../src/lib/requestContext');
  const auditMutations = require('../src/middleware/auditMutations');
  const realRecord = auditService.record;
  let server;
  afterEach(async () => {
    auditService.record = realRecord;
    if (server) await new Promise((r) => server.close(r));
    server = null;
  });

  async function start({ signedIn = true, record }) {
    const events = [];
    auditService.record = async (...args) => { events.push(args); if (record) record(); };
    const app = express();
    app.use((req, res, next) => runWithRequestId('req-1', next)); // what requestId middleware does
    const api = express.Router();
    api.use(auditMutations);
    api.use((req, res, next) => { if (signedIn) { req.user = { id: 'user-1' }; req.tenant = { id: 'org-1' }; } next(); });
    const jobs = express.Router();
    jobs.post('/jobs', (req, res) => res.status(201).json({}));
    jobs.delete('/jobs/:id', (req, res) => res.status(204).end());
    jobs.patch('/bad', (req, res) => res.status(400).json({}));
    jobs.get('/jobs', (req, res) => res.json([]));
    api.use('/', jobs);
    app.use('/api/v1', api);
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const call = async (method, p) => { const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${p}`, { method }); await new Promise((r) => setTimeout(r, 30)); return res.status; };
    return { events, call };
  }

  it('records one generic event for a successful mutation: actor, organization, route pattern, no body', async () => {
    const { events, call } = await start({});
    expect(await call('POST', '/jobs')).toBe(201);
    expect(await call('DELETE', '/jobs/123')).toBe(204);
    expect(events).toHaveLength(2);
    expect(events[0].slice(0, 3)).toEqual(['org-1', 'user-1', 'http.post /api/v1/jobs']);
    expect(events[1][2]).toBe('http.delete /api/v1/jobs/:id'); // the pattern, never the raw id
    expect(events[0][3].metadata).toMatchObject({ status: 201, generic: true });
  });

  it('records nothing for a read, a failed mutation, or a caller who is not signed in', async () => {
    const a = await start({});
    await a.call('GET', '/jobs');
    await a.call('PATCH', '/bad');
    expect(a.events).toEqual([]);
    await new Promise((r) => server.close(r));
    const b = await start({ signedIn: false });
    await b.call('POST', '/jobs');
    expect(b.events).toEqual([]);
  });

  it('stands down when a service already wrote a specific event for the request', async () => {
    const events = [];
    auditService.record = async (...args) => { markAudited(); events.push(args); }; // what the real record() does first
    const app = express();
    app.use((req, res, next) => runWithRequestId('req-2', next));
    const api = express.Router();
    api.use(auditMutations);
    api.use((req, res, next) => { req.user = { id: 'user-1' }; req.tenant = { id: 'org-1' }; next(); });
    api.post('/invite', async (req, res) => { await auditService.record('org-1', 'user-1', 'member.invited'); res.status(201).json({}); });
    app.use('/api/v1', api);
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/invite`, { method: 'POST' });
    await new Promise((r) => setTimeout(r, 30));
    expect(res.status).toBe(201);
    expect(events.map((e) => e[2])).toEqual(['member.invited']); // the specific event only, no generic duplicate
  });
});

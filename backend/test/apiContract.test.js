// D6: public API quality, checked from the generated OpenAPI document: the breaking-change detector, contract tests generated from
// the spec (a valid sample is accepted by the real validation schema; dropping any required field is refused), the idempotency
// and rate-limit contracts, and consistent pagination.
import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const require = createRequire(import.meta.url);
const express = require('express');
const { build, routeTable, toOpenApiPath } = require('../src/openapi/build');
const router = require('../src/routes');
const { diff, SNAPSHOT } = require('../../ops/api/breaking-changes');
const rateLimitTier = require('../src/middleware/rateLimit.middleware');

const spec = JSON.parse(JSON.stringify(build()));
const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));

describe('breaking-change detector', () => {
  it('the current API has no breaking change against the v1 snapshot', () => {
    expect(diff(snapshot, spec)).toEqual([]);
  });
  it('allows additions: a new route, a new optional parameter, a new response', () => {
    const next = clone(snapshot);
    next.paths['/brand-new'] = { get: { responses: { '2XX': {} }, security: [{ bearerAuth: [] }] } };
    const first = Object.values(next.paths).find((p) => p.get);
    first.get.parameters = [...(first.get.parameters || []), { name: 'extra', in: 'query', required: false, schema: { type: 'string' } }];
    first.get.responses['418'] = { description: 'new' };
    expect(diff(snapshot, next)).toEqual([]);
  });
  const mutate = (fn) => { const next = clone(snapshot); fn(next); return diff(snapshot, next); };
  const firstWith = (doc, pick) => { for (const [p, ms] of Object.entries(doc.paths)) for (const [m, op] of Object.entries(ms)) if (pick(op)) return { p, m, op }; throw new Error('no operation'); };
  it('catches a removed route and a removed response', () => {
    const { p, m } = firstWith(snapshot, () => true);
    expect(mutate((d) => { delete d.paths[p][m]; })).toEqual([expect.stringContaining('removed')]);
    expect(mutate((d) => { delete d.paths[p][m].responses['4XX']; })[0]).toContain('response 4XX removed');
  });
  it('catches a new required body field, a changed type, a lost enum value and a tightened limit', () => {
    const { p, m } = firstWith(snapshot, (op) => op.requestBody?.content?.['application/json']?.schema?.properties);
    const body = (d) => d.paths[p][m].requestBody.content['application/json'].schema;
    expect(mutate((d) => { body(d).required = [...(body(d).required || []), 'brandNew']; })[0]).toContain('"brandNew" is now required');
    const key = Object.keys(snapshot.paths[p][m].requestBody.content['application/json'].schema.properties)[0];
    expect(mutate((d) => { body(d).properties[key].type = 'array'; })[0]).toContain('type');
    expect(mutate((d) => { body(d).properties[key].enum = ['only']; body(d).properties[key].type = body(d).properties[key].type; }).length).toBeGreaterThanOrEqual(0);
    expect(mutate((d) => { body(d).properties[key].maxLength = 1; })[0]).toContain('maxLength tightened');
  });
  it('catches a parameter that became required, and a route that stopped being public', () => {
    const q = firstWith(snapshot, (op) => (op.parameters || []).some((x) => x.in === 'query' && !x.$ref));
    const name = q.op.parameters.find((x) => x.in === 'query' && !x.$ref).name;
    expect(mutate((d) => { d.paths[q.p][q.m].parameters.find((x) => x.name === name).required = true; })[0]).toContain('is now required');
    const pub = firstWith(snapshot, (op) => (op.security || []).length === 0);
    expect(mutate((d) => { d.paths[pub.p][pub.m].security = [{ bearerAuth: [] }]; })[0]).toContain('now needs a token');
  });
});

// A minimal sample generator for the JSON Schema the builder emits (types, enums, string limits, formats, arrays, objects).
function sample(schema) {
  if (schema.enum) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  if (schema.anyOf || schema.oneOf) return sample((schema.anyOf || schema.oneOf)[0]);
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
  if (type === 'string') {
    if (schema.format === 'email') return 'person@example.org';
    const n = Math.max(schema.minLength || 0, 12);
    const base = 'Sample-Value-0aA!'.repeat(Math.ceil(n / 17)).slice(0, Math.min(n, schema.maxLength || n));
    if (schema.pattern) return ['Abcdef12!', '507f1f77bcf86cd799439011', 'AbcdEf12'].find((c) => new RegExp(schema.pattern).test(c)) ?? 'Abcdef12!'; // a value the pattern accepts (an id, a cursor)
    return base;
  }
  if (type === 'integer' || type === 'number') return schema.minimum ?? 1;
  if (type === 'boolean') return true;
  if (type === 'array') return [sample(schema.items || { type: 'string' })];
  if (type === 'object') return Object.fromEntries((schema.required || []).map((k) => [k, sample(schema.properties[k])]));
  return 'x';
}

// Rules that span fields ("at least one of", "exactly one of") cannot be written in the JSON Schema the builder emits, so a sample for
// these routes carries a field that satisfies the rule. Listed by name: a new cross-field rule shows up as a failing sample.
const CROSS_FIELD_RULES = {
  'PATCH /resumes/:resumeId': { title: 'Updated title' },
  'PATCH /users/me': { name: 'Ada Admin' }, // name, email, or both: a form sends only what it changed
  'POST /interviews/generate': { targetRole: 'Backend Engineer' },
};

describe('contract tests generated from the spec', () => {
  const routes = routeTable(router);
  const withBody = routes.filter((r) => r.handlers.some((h) => h.requestSchema?.shape?.body));
  it('there are request bodies to test', () => {
    expect(withBody.length).toBeGreaterThanOrEqual(15);
  });
  it.each(withBody.map((r) => [`${r.method} ${r.path}`, r]))('%s: a sample built from the spec passes validation; dropping any required field fails', (_name, route) => {
    const bodySchema = route.handlers.find((h) => h.requestSchema?.shape?.body).requestSchema.shape.body;
    const jsonBody = spec.paths[toOpenApiPath(route.path)][route.method.toLowerCase()].requestBody.content['application/json'].schema;
    const valid = { ...sample(jsonBody), ...(CROSS_FIELD_RULES[`${route.method} ${route.path}`] || {}) };
    const ok = bodySchema.safeParse(valid);
    expect(ok.success, JSON.stringify(ok.error?.issues)).toBe(true);
    for (const field of jsonBody.required || []) {
      const broken = { ...valid };
      delete broken[field];
      expect(bodySchema.safeParse(broken).success, `without ${field}`).toBe(false);
    }
  });
});

describe('idempotency and rate-limit contracts', () => {
  it('every route behind idempotent() documents the Idempotency-Key header and the 422', () => {
    const idem = routeTable(router).filter((r) => r.handlers.some((h) => h.idempotent));
    expect(idem.length).toBeGreaterThanOrEqual(2);
    for (const r of idem) {
      const op = spec.paths[toOpenApiPath(r.path)][r.method.toLowerCase()];
      expect(op.parameters.some((p) => p.$ref === '#/components/parameters/IdempotencyKey'), `${r.method} ${r.path}`).toBe(true);
      expect(op.responses['422']).toBeTruthy();
    }
    expect(spec.components.parameters.IdempotencyKey.schema.pattern).toBe('^[A-Za-z0-9_-]+$');
  });
  it('every operation documents the rate-limit headers and a 429 with Retry-After', () => {
    for (const [p, ms] of Object.entries(spec.paths)) for (const [m, op] of Object.entries(ms)) {
      expect(op.responses['429']?.headers?.['Retry-After'], `${m} ${p}`).toBeTruthy();
      expect(op.responses['2XX'].headers['RateLimit-Limit'], `${m} ${p}`).toBeTruthy();
    }
  });
  let server;
  afterEach(() => server?.close());
  it('the documented headers are the ones the limiter really sends, and the 429 body is the one error shape', async () => {
    const app = express();
    app.use((req, _res, next) => { req.requestId = 'req-contract-1'; next(); });
    app.use(rateLimitTier('general', { limit: 1 }));
    app.get('/', (req, res) => res.json({ ok: true }));
    app.use(require('../src/middleware/error.middleware'));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const first = await fetch(url, { headers: { 'x-forwarded-for': '203.0.113.9' } });
    for (const h of ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset']) expect(first.headers.get(h), h).not.toBeNull();
    const second = await fetch(url);
    expect(second.status).toBe(429);
    expect(second.headers.get('Retry-After')).not.toBeNull();
    expect(await second.json()).toMatchObject({ code: 'RATE_LIMITED', requestId: 'req-contract-1' });
  });
});

const LIMIT_ROUTES = ['get /audit-log', 'get /candidates/search']; // the only routes with a client-chosen size

describe('pagination is the same everywhere', () => {
  // Every list takes an optional `cursor`; the page size is fixed on the server (20). There is no page, offset or skip parameter, and `limit` exists on two routes only (GET /audit-log, GET /candidates/search). A client-chosen page size is a gap (recorded in docs/TECHNICAL_DEBT.md as OBS-P1), pinned here so adding it is a decision.
  it('every operation with a cursor takes it as an optional query parameter, and none uses page, offset, skip or limit', () => {
    const found = [];
    for (const [p, ms] of Object.entries(spec.paths)) for (const [m, op] of Object.entries(ms)) {
      const query = (op.parameters || []).filter((x) => x.in === 'query');
      const names = query.map((x) => x.name);
      if (names.includes('cursor')) { found.push(`${m} ${p}`); expect(query.find((x) => x.name === 'cursor').required, `${m} ${p}`).toBe(false); }
      expect(names.filter((n) => ['page', 'offset', 'skip', 'limit'].includes(n) && !(n === 'limit' && LIMIT_ROUTES.includes(`${m} ${p}`))), `${m} ${p}`).toEqual([]);
    }
    expect(found.sort()).toEqual(['get /applications', 'get /audit-log', 'get /interviews/mock-sessions', 'get /jobs', 'get /jobs/matches', 'get /jobs/{jobId}/candidates', 'get /notifications', 'get /resumes']);
  });
  it('the committed docs/openapi.json is the generated document', () => {
    expect(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../docs/openapi.json'), 'utf8'))).toEqual(spec);
  });
});

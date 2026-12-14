// R-20: one typed error taxonomy. Every error code the backend can send is in src/lib/errorCodes.json with its HTTP status; every
// error leaves through error.middleware.js in one shape; no route answers an error by hand; no raw stack or internal message
// reaches a client. The frontend has a matching test (shared/api/errorMessages.test.js) that every code has a user message.
import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const express = require('express');
const ApiError = require('../src/lib/ApiError');
const errorHandler = require('../src/middleware/error.middleware');
const catalog = require('../src/lib/errorCodes.json');

const SRC = path.resolve(__dirname, '../src');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
const files = walk(SRC);
const text = (f) => fs.readFileSync(f, 'utf8');

describe('the catalog covers every code the source can send', () => {
  it('each `new ApiError(status, CODE` in src is catalogued with the same status', () => {
    const problems = [];
    for (const f of files) {
      for (const m of text(f).matchAll(/new ApiError\((\d{3}),\s*'([A-Z_]+)'/g)) {
        const entry = catalog[m[2]];
        if (!entry) problems.push(`${path.relative(SRC, f)}: ${m[2]} not in errorCodes.json`);
        else if (entry.status !== Number(m[1])) problems.push(`${m[2]}: ${m[1]} in source, ${entry.status} in the catalog`);
      }
    }
    expect(problems).toEqual([]);
  });
  it('each ApiError factory is catalogued with its status', () => {
    const probes = { badRequest: ApiError.badRequest('x'), unauthorized: ApiError.unauthorized(), forbidden: ApiError.forbidden(), notFound: ApiError.notFound(), conflict: ApiError.conflict('x'), tooManyRequests: ApiError.tooManyRequests(), serviceUnavailable: ApiError.serviceUnavailable(), internal: ApiError.internal() };
    for (const [name, e] of Object.entries(probes)) expect(catalog[e.code]?.status, name).toBe(e.statusCode);
  });
  it('no code in the catalog is unused', () => {
    const all = files.map(text).join('\n');
    const factoryCodes = new Set(['BAD_REQUEST', 'UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND', 'CONFLICT', 'RATE_LIMITED', 'SERVICE_UNAVAILABLE', 'INTERNAL']);
    for (const code of Object.keys(catalog)) expect(factoryCodes.has(code) || all.includes(`'${code}'`), code).toBe(true);
  });
});

describe('no route answers an error by hand', () => {
  it('only the error middleware, the metrics endpoint and bare 4xx without a body use res.status(4xx/5xx)', () => {
    const offenders = [];
    for (const f of files) {
      const rel = path.relative(SRC, f).replace(/\\/g, '/');
      if (rel === 'middleware/error.middleware.js' || rel === 'lib/metrics.js') continue;
      text(f).split('\n').forEach((line, i) => { if (/\.status\((4|5)\d\d\)\.(json|send)\(/.test(line)) offenders.push(`${rel}:${i + 1}`); });
    }
    expect(offenders).toEqual([]);
  });
});

let server;
afterEach(() => server?.close());
async function call(thrower) {
  const app = express();
  app.use((req, _res, next) => { req.requestId = 'req-test-1'; next(); });
  app.get('/boom', (req, res, next) => { try { thrower(); } catch (e) { next(e); } });
  app.use(errorHandler);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/boom`);
  return { status: res.status, body: await res.json() };
}

describe('every error leaves in one shape and never carries a stack or an internal message', () => {
  const secret = 'ECONNREFUSED 10.0.3.7:27017 at Connection.connect (/app/node_modules/mongodb/lib/x.js:12:5)';
  it('a raw Error becomes 500 INTERNAL with a generic message and no stack, details or text of the original', async () => {
    const { status, body } = await call(() => { throw new Error(secret); });
    expect(status).toBe(500);
    expect(body).toEqual({ code: 'INTERNAL', message: 'Internal server error', requestId: 'req-test-1' });
    expect(JSON.stringify(body)).not.toMatch(/ECONNREFUSED|node_modules|\bat \w/);
  });
  it('an ApiError 5xx hides its message and details too', async () => {
    const { body } = await call(() => { throw new ApiError(503, 'SERVICE_UNAVAILABLE', secret, { stack: secret }); });
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
    expect(body.details).toBeUndefined();
  });
  it('typed 4xx errors keep code, message and requestId', async () => {
    const { status, body } = await call(() => { throw ApiError.notFound('Job'); });
    expect(status).toBe(404);
    expect(body).toMatchObject({ code: 'NOT_FOUND', message: 'Job not found', requestId: 'req-test-1' });
  });
  it('database and parser errors are mapped to catalogued codes', async () => {
    const dup = await call(() => { throw Object.assign(new Error('E11000 duplicate key {email: "a@b.c"}'), { code: 11000 }); });
    expect(dup.body.code).toBe('CONFLICT');
    expect(JSON.stringify(dup.body)).not.toContain('E11000');
    const cast = await call(() => { throw Object.assign(new Error('Cast to ObjectId failed'), { name: 'CastError', path: '_id' }); });
    expect(cast.body.code).toBe('BAD_REQUEST');
    for (const r of [dup, cast]) expect(catalog[r.body.code].status).toBe(r.status);
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { build, routeTable, toOpenApiPath } = require('../src/openapi/build');
const descriptions = require('../src/openapi/descriptions');
const router = require('../src/routes');

const FRONTEND_SRC = path.resolve(__dirname, '../../frontend/src');
const key = (r) => `${r.method} ${r.path}`;
const routes = routeTable(router);
const doc = build(router);
const operations = Object.entries(doc.paths).flatMap(([p, ops]) => Object.entries(ops).map(([m, op]) => ({ method: m.toUpperCase(), path: p, op })));

describe('OpenAPI document (R-15)', () => {
  it('has an operation for every route in the real route table, and nothing else', () => {
    expect(operations).toHaveLength(routes.length);
    for (const r of routes) expect(doc.paths[toOpenApiPath(r.path)]?.[r.method.toLowerCase()], key(r)).toBeTruthy();
  });

  it('fails for an undocumented route: every route has a summary, and no summary is stale', () => {
    const undocumented = routes.map(key).filter((k) => !descriptions[k]);
    expect(undocumented, 'routes with no entry in src/openapi/descriptions.js').toEqual([]);
    const stale = Object.keys(descriptions).filter((k) => !routes.some((r) => key(r) === k));
    expect(stale, 'descriptions for routes that do not exist').toEqual([]);
  });

  it('a body the schema allows to be left out is documented as not required (POST /learning/plans: no body means the latest report)', () => {
    expect(doc.paths['/learning/plans'].post.requestBody.required).toBe(false);
    expect(doc.paths['/auth/login'].post.requestBody.required).toBe(true);
  });

  it('describes request bodies from the validation schemas', () => {
    const login = doc.paths['/auth/login'].post;
    expect(login.requestBody.content['application/json'].schema.properties).toHaveProperty('email');
    expect(login.requestBody.content['application/json'].schema.required).toEqual(expect.arrayContaining(['email', 'password']));
    expect(login.security).toEqual([]); // public
    expect(doc.paths['/resumes'].get.security).toEqual([{ bearerAuth: [] }]);
    const byId = doc.paths['/resumes/{resumeId}'].get;
    expect(byId.parameters.find((p) => p.name === 'resumeId')).toMatchObject({ in: 'path', required: true });
  });

  it('records who may call each route', () => {
    expect(operations.every((o) => o.op['x-access'])).toBe(true);
    expect(operations.filter((o) => o.op['x-access'].type === 'public').map((o) => o.path)).toEqual(expect.arrayContaining(['/auth/login', '/auth/signup']));
  });

  it('the committed docs/openapi.json is the generated one (run: node scripts/openapi.js --write)', () => {
    const committed = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../docs/openapi.json'), 'utf8'));
    expect(committed).toEqual(JSON.parse(JSON.stringify(doc)));
  });
});

// Every API call the frontend makes must be an operation in the document (method and path shape), not merely a route.
describe('frontend calls are documented operations (R-15)', () => {
  const files = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) files(full, out);
      else if (/\.jsx?$/.test(e.name) && !/\.test\./.test(e.name)) out.push(full);
    }
    return out;
  };
  const calls = files(FRONTEND_SRC).flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/axiosClient\s*\.\s*(get|post|put|patch|delete)\s*\(\s*([`'"])([^`'"]+)\2/g)].map((m) => ({ file: path.relative(FRONTEND_SRC, f), method: m[1].toUpperCase(), url: m[3] })));

  it('finds the calls (so the check cannot pass by seeing none)', () => {
    expect(calls.length).toBeGreaterThan(20);
  });
  it('every call matches a documented operation', () => {
    const shape = (u) => u.split('?')[0].replace(/\$\{[^}]*\}/g, '{x}').replace(/\{[A-Za-z]+\}/g, '{x}');
    const known = new Set(operations.map((o) => `${o.method} ${shape(o.path)}`));
    const missing = calls.filter((c) => !known.has(`${c.method} ${shape(c.url)}`)).map((c) => `${c.file}: ${c.method} ${c.url}`);
    expect(missing, 'frontend calls with no documented operation').toEqual([]);
  });
});

describe('GET /api/v1/openapi.json', () => {
  let server;
  let base;
  beforeAll(async () => {
    server = http.createServer(require('../src/app'));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(() => new Promise((r) => server.close(r)));
  it('serves the generated document without authentication', async () => {
    const res = await fetch(`${base}/api/v1/openapi.json`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.openapi).toBe('3.1.0');
    expect(Object.keys(body.paths).length).toBe(Object.keys(doc.paths).length);
  });
});

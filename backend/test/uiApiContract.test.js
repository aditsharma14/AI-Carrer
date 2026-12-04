import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_SRC = path.resolve(here, '../../frontend/src');

// UI/API contract (audit finding API-01, milestone M1.2): every API call the frontend
// makes must match a route the backend really has, by method AND path. This was the
// manual script docs/audit-evidence/04-ui-api-contract.js; it is a test now so it
// fails the build when a call has no route. Nothing here needs a database or a server.
//
// Limits, stated: it reads calls written as axiosClient.<method>('<literal url>'), which
// is how every call in the frontend is written. A call whose URL is not a literal cannot
// be checked, so the test also fails if it finds one (rather than silently skipping it).
// It compares method and path shape; it does not compare request bodies.

// The real route table: the same router the app mounts under /api/v1, walked layer by layer.
function backendRoutes() {
  const root = require('../src/routes');
  const found = [];
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) found.push({ method: method.toUpperCase(), path: layer.route.path });
      } else if (layer.handle?.stack) {
        walk(layer.handle.stack);
      }
    }
  };
  walk(root.stack);
  return found.map((r) => ({ ...r, re: new RegExp(`^${r.path.replace(/:[A-Za-z]+/g, '[^/]+')}$`) }));
}

function sourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (/\.jsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

const ANY_CALL = /axiosClient\s*\.\s*(get|post|put|patch|delete)\s*\(/g;
const LITERAL_CALL = /axiosClient\s*\.\s*(get|post|put|patch|delete)\s*\(\s*([`'"])([^`'"]+)\2/g;

function frontendCalls() {
  const calls = [];
  const nonLiteral = [];
  for (const file of sourceFiles(FRONTEND_SRC)) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(FRONTEND_SRC, file).split(path.sep).join('/');
    const literal = [...src.matchAll(LITERAL_CALL)];
    for (const m of literal) calls.push({ file: rel, method: m[1].toUpperCase(), url: m[3] });
    const all = [...src.matchAll(ANY_CALL)].length;
    if (all !== literal.length) nonLiteral.push(`${rel}: ${all - literal.length} call(s) with a non-literal URL`);
  }
  return { calls, nonLiteral };
}

function unmatched(calls, routes) {
  return calls.filter((c) => {
    const urlPath = c.url.split('?')[0].replace(/\$\{[^}]+\}/g, 'X');
    return !routes.some((r) => r.method === c.method && r.re.test(urlPath));
  });
}

describe('UI/API contract: every frontend API call has a backend route', () => {
  const routes = backendRoutes();
  const { calls, nonLiteral } = frontendCalls();

  it('finds the real route table and the frontend calls (so a pass cannot mean "found nothing")', () => {
    expect(routes.length).toBeGreaterThan(40);
    expect(calls.length).toBeGreaterThan(40);
  });

  it('every call is written in a form this test can check', () => {
    expect(nonLiteral).toEqual([]);
  });

  it('reports 0 frontend calls without a backend route', () => {
    const missing = unmatched(calls, routes).map((c) => `${c.method} ${c.url}   (${c.file})`);
    expect(missing).toEqual([]);
  });

  it('the pipeline and resume-edit routes the UI relies on exist', () => {
    const has = (method, p) => routes.some((r) => r.method === method && r.path === p);
    expect(has('POST', '/resumes/upload')).toBe(true);
    expect(has('POST', '/resumes')).toBe(true);
    expect(has('PATCH', '/resumes/:resumeId')).toBe(true);
    expect(has('DELETE', '/resumes/:resumeId')).toBe(true);
    expect(has('POST', '/jobs/:jobId/apply')).toBe(true);
    expect(has('PATCH', '/jobs/:jobId/applications/:applicationId/status')).toBe(true);
  });

  it('can fail: a call to a route that does not exist, or with the wrong method, is reported', () => {
    const fake = [
      { file: 'x.js', method: 'POST', url: '/resumes/manual' }, // the original API-01 mismatch
      { file: 'x.js', method: 'PUT', url: '/resumes' }, // right path, wrong method (no PUT route exists)
      { file: 'x.js', method: 'POST', url: '/resumes' }, // fine
      { file: 'x.js', method: 'PATCH', url: `/jobs/\${jobId}/applications/\${applicationId}/status` }, // fine
    ];
    expect(unmatched(fake, routes).map((c) => `${c.method} ${c.url}`)).toEqual(['POST /resumes/manual', 'PUT /resumes']);
  });
});

// The frontend keeps a copy of the pipeline rules only to decide which moves to offer; the
// backend map is the source of truth. If they drift the UI would offer moves the server refuses.
describe('the frontend pipeline copy matches the backend map', () => {
  it('has the same statuses and the same allowed moves', async () => {
    const backend = require('../src/modules/jobs/application.transitions');
    const frontend = await import(pathToFileURL(path.join(FRONTEND_SRC, 'features/pipeline/transitions.js')).href);
    expect(frontend.STATUSES).toEqual(backend.STATUSES);
    expect(frontend.TRANSITIONS).toEqual(backend.TRANSITIONS);
  });
});

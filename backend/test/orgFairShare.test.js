import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

const require = createRequire(import.meta.url);
const express = require('express');
const { orgFairShare, inFlightCount } = require('../src/middleware/orgFairShare.middleware');

let server;
afterEach(() => server?.close());

// A server whose handler waits for `release()` so a test can hold requests in flight.
async function serve(options) {
  const gates = [];
  const app = express();
  app.use((req, res, next) => {
    if (req.headers['x-org']) req.tenant = { id: req.headers['x-org'] };
    next();
  });
  app.use(orgFairShare(options));
  app.get('/', (req, res) => new Promise((resolve) => gates.push(() => { res.json({ ok: true }); resolve(); })));
  app.get('/fast', (req, res) => res.json({ ok: true }));
  app.use(require('../src/middleware/error.middleware'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { get: (org, path = '/') => fetch(base + path, { headers: org ? { 'x-org': org } : {} }), open: () => gates.length, release: () => gates.splice(0).forEach((g) => g()) };
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('window quota per organization', () => {
  it('one org that exhausts its minute is refused with ORG_QUOTA_EXCEEDED; another org is unaffected', async () => {
    const s = await serve({ perMinute: 3, maxInFlight: 100, store: undefined });
    for (let i = 0; i < 3; i++) expect((await s.get('noisy', '/fast')).status).toBe(200);
    const refused = await s.get('noisy', '/fast');
    expect(refused.status).toBe(429);
    expect((await refused.json()).code).toBe('ORG_QUOTA_EXCEEDED');
    expect(refused.headers.get('retry-after')).toBeTruthy();
    expect((await s.get('quiet', '/fast')).status).toBe(200);
  });

  it('a request with no organization is not counted here (the per-user tiers apply)', async () => {
    const s = await serve({ perMinute: 1, maxInFlight: 1 });
    for (let i = 0; i < 4; i++) expect((await s.get(null, '/fast')).status).toBe(200);
  });
});

describe('bulkhead per organization', () => {
  it('an org at its in-flight limit gets ORG_BUSY while another org is served; a finished request frees a slot', async () => {
    const s = await serve({ perMinute: 1000, maxInFlight: 2 });
    const held = [s.get('noisy'), s.get('noisy')];
    await tick();
    expect(s.open()).toBe(2);
    const busy = await s.get('noisy');
    expect(busy.status).toBe(429);
    expect((await busy.json()).code).toBe('ORG_BUSY');
    expect(busy.headers.get('retry-after')).toBe('1');
    const other = s.get('quiet');
    await tick();
    expect(s.open()).toBe(3); // the quiet org's request reached its handler
    s.release();
    expect((await Promise.all([...held, other])).map((r) => r.status)).toEqual([200, 200, 200]);
    await tick();
    expect(inFlightCount('noisy')).toBe(0);
    const again = s.get('noisy');
    await tick();
    s.release();
    expect((await again).status).toBe(200);
  });

  it('a client that disconnects mid-request frees its slot', async () => {
    const s = await serve({ perMinute: 1000, maxInFlight: 1 });
    const ac = new AbortController();
    const aborted = fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { 'x-org': 'o' }, signal: ac.signal }).catch(() => 'aborted');
    await tick();
    expect(inFlightCount('o')).toBe(1);
    ac.abort();
    expect(await aborted).toBe('aborted');
    await tick(60);
    expect(inFlightCount('o')).toBe(0);
    s.release();
  });
});

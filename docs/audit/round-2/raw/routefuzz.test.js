// Round 2: type and operator attack on EVERY route read from the live Express app (not from a hand-written table).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const B = 'C:/MyCode/AI-Carrer/backend/';
const require = createRequire(B + 'x.js');
const { startHarness } = require(B + 'test/integration/support/harness');
const { createUserWithOrg } = require(B + 'test/integration/support/factories');
const { tokenFor } = require(B + 'test/integration/support/session');
process.env.RATE_LIMIT_AI_MAX = '1000000'; process.env.RATE_LIMIT_GENERAL_MAX = '1000000';
const OUT = process.env.FUZZ_OUT || 'C:/MyCode/AI-Carrer/docs/audit/round-2/raw/routefuzz-results.json';
const ID = '507f1f77bcf86cd799439011';

function collect(stack, prefix = '', acc = []) {
  for (const l of stack) {
    if (l.route) for (const m of Object.keys(l.route.methods)) acc.push({ method: m.toUpperCase(), path: prefix + l.route.path });
    else if (l.handle?.stack) collect(l.handle.stack, prefix, acc);
  }
  return acc;
}
const fileKeys = (() => { const d = B + 'src/modules/'; const out = new Set(); for (const m of fs.readdirSync(d)) { for (const f of fs.readdirSync(d + m)) if (f.endsWith('.validation.js')) for (const x of fs.readFileSync(d + m + '/' + f, 'utf8').matchAll(/\b([A-Za-z_]\w*)\s*:\s*(?:z\.|objectId|[a-z]\w*(?:Schema|Id)\b|[a-z]+\()/g)) out.add(x[1]); } return [...out]; })();
const KEYS_OLD = ['message','answer','decision','status','account','password','currentPassword','newPassword','email','name','title','summary','skills','experience','education','jobId','interviewSetId','targetRole','skillGapReportId','token','role','organizationName','description','requirements','confirm','q','limit','cursor','page','from','to','action','type','kind','rating','comment','text','category','membershipId','sessionId','resumeId','candidateId','userId','orgId','id','_id','sort','order','fields','filter','search','level','count','difficulty','interviewType','jobTitle','company','location','salary','open','closed'];
const KEYS = [...new Set([...fileKeys, 'message','answer','jobId','status','email','password','__proto__','constructor'])].slice(0, 60);
const LONG = 'A'.repeat(300000);
let deep = 'x'; for (let i = 0; i < 200; i++) deep = { a: deep };
const VALUES = [
  { $ne: null }, { $where: 'sleep(5000)' }, { $in: [ID] }, [], [{ $ne: 1 }], 123, true, null, LONG, deep, JSON.parse('{"__proto__":{"admin":true}}'), '\u0000',
];
describe('route fuzz', { timeout: 7200000 }, () => {
  let h, routes, tokenAdmin, tokenSeeker, orgAdmin, orgSeeker, results = [], counts = {}, total = 0;
  beforeAll(async () => {
    h = await startHarness();
    const app = require(B + 'src/app');
    const stack = (app.router || app._router).stack;
    routes = collect(stack);
    const seen = new Set(); routes = routes.filter((r) => { const k = r.method + ' ' + r.path; if (seen.has(k)) return false; seen.add(k); return true; });
    if (process.env.ROUTE_FILTER) routes = routes.filter((r) => new RegExp(process.env.ROUTE_FILTER).test(r.method + ' ' + r.path));
    orgAdmin = await createUserWithOrg(h.mongoose, { role: 'org_admin' });
    orgSeeker = await createUserWithOrg(h.mongoose, { role: 'seeker' });
    tokenAdmin = await tokenFor(h, orgAdmin.user.id);
    tokenSeeker = await tokenFor(h, orgSeeker.user.id);
  });
  afterAll(async () => { fs.writeFileSync(OUT, JSON.stringify({ routeCount: routes.length, total, keysUsed: KEYS, counts, routes: routes.map((r) => r.method + ' ' + r.path), results }, null, 1)); await h.stop(); });

  async function send(route, { who, params, query, body, rawBody, ctype }) {
    let path = route.path.replace(/:([A-Za-z]+)/g, (_, p) => encodeURIComponent((params && params[p]) ?? ID));
    if (query) path += (path.includes('?') ? '&' : '?') + query;
    const token = who === 'admin' ? tokenAdmin : who === 'seeker' ? tokenSeeker : undefined;
    const orgId = who === 'admin' ? orgAdmin.organization.id : who === 'seeker' ? orgSeeker.organization.id : undefined;
    const headers = {};
    if (rawBody !== undefined) headers['content-type'] = ctype || 'application/json';
    const t0 = Date.now();
    let res;
    try {
      res = await h.request(route.method, path.replace('/api/v1', ''), { token, orgId, headers, ...(rawBody !== undefined ? {} : body !== undefined ? { body } : {}) , ...(rawBody !== undefined ? { } : {}) });
    } catch (e) { await new Promise((r) => setTimeout(r, 200)); try { res = await h.request(route.method, path.replace('/api/v1', ''), { token, orgId, headers, ...(rawBody !== undefined ? {} : body !== undefined ? { body } : {}) }); return { status: res.status, ms: Date.now() - t0, retried: true }; } catch (e2) { return { status: 'ERR ' + e2.message + ' / ' + (e2.cause?.code || '') }; } }
    return { status: res.status, ms: Date.now() - t0 };
  }

  it('matrix', async () => {
    expect(routes.length).toBeGreaterThan(process.env.ROUTE_FILTER ? 0 : 50);
    const skip = (r) => /\/auth\/(login|signup)$/.test(r.path) === false && false;
    for (const route of routes) {
      if (/stream/.test(route.path)) { /* SSE: still try once with a bad body */ }
      for (const who of ['admin', 'seeker', 'anon']) {
        const cases = [];
        const hasBody = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(route.method);
        const pnames = [...route.path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]);
        // params: wrong shapes in every path param
        for (const p of pnames) for (const v of ['{"$ne":null}', '[object Object]', '%00', '..%2f..%2fetc', 'null', 'a'.repeat(5000), '0'.repeat(24), 'z'.repeat(24)]) cases.push({ kind: 'param:' + p, val: v, args: { params: { [p]: v } } });
        // query: every key, every operator spelling
        if (route.method === 'GET' || who === 'admin') {
          for (const k of KEYS) {
            for (const q of [`${k}[$ne]=x`, `${k}[]=a&${k}[]=b`, `${k}=a&${k}=b`, `${k}=${encodeURIComponent('{"$ne":null}')}`, `${k}=%00`, `${k}=-1`]) cases.push({ kind: 'query', val: q, args: { query: q } });
          }
          cases.push({ kind: 'query', val: '__proto__[admin]=1', args: { query: '__proto__[admin]=1' } });
        }
        // body: every key x every value; top-level wrong shapes
        if (hasBody) {
          for (const k of KEYS) for (const v of VALUES) { if (who !== 'admin' && v === LONG) continue; cases.push({ kind: 'body:' + k, val: typeof v === 'string' ? v.slice(0, 40) : JSON.stringify(v)?.slice(0, 60), args: { body: { [k]: v } } }); }
          for (const v of [[], [1], 'x', 7, null, true]) cases.push({ kind: 'body-toplevel', val: JSON.stringify(v), args: { rawBody: JSON.stringify(v) } });
          cases.push({ kind: 'body-invalid-json', val: '{', args: { rawBody: '{' } });
          cases.push({ kind: 'body-wrong-ctype', val: 'text/plain', args: { rawBody: '{"a":1}', ctype: 'text/plain' } });
          cases.push({ kind: 'body-form-ctype', val: 'x-www-form-urlencoded', args: { rawBody: 'a[$ne]=1&message[$gt]=', ctype: 'application/x-www-form-urlencoded' } });
        }
        // limit work: if more than 400 cases, still run all for admin only; sample for others
        const runList = who === 'admin' ? cases : cases.filter((_, i) => i % 9 === 0);
        for (const c of runList) {
          const r = await send(route, { who, ...c.args });
          const key = route.method + ' ' + route.path + ' ' + who; counts[key] = counts[key] || {}; counts[key][r.status] = (counts[key][r.status] || 0) + 1; total += 1; if (!(r.status >= 400 && r.status < 500) || r.ms > 3000) results.push({ route: route.method + ' ' + route.path, who, kind: c.kind, val: c.val, status: r.status, ms: r.ms });
        }
      }
    }
  });
});

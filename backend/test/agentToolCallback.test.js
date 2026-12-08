import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import http from 'node:http';

// The one endpoint the Python service uses to reach tenant data (ADR 0013, checkpoint c2): who may call it, what a per-run token binds,
// and that nothing the caller sends can change whose data a tool reads.
const require = createRequire(import.meta.url);
process.env.MONGODB_URI ||= 'mongodb://callback.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'x';
process.env.JWT_REFRESH_SECRET ||= 'x';
const express = require('express');
const { z } = require('zod');
const env = require('../src/config/env');
const logger = require('../src/config/logger');
const errorHandler = require('../src/middleware/error.middleware');
const { router, deps, PATH } = require('../src/ai/agentCallback/agentToolCallback');
const { mintRunToken, verifyRunToken, RunTokenError } = require('../src/ai/agentCallback/runToken');
const { verifyServiceAuth } = require('../src/ai/agentCallback/serviceAuth');
const { sign } = require('../src/ai/serviceClient');
const { AGENTS } = require('../src/ai/agents');
const { defineTool } = require('../src/ai/runtime/tool');

const SECRET = 'callback-test-secret-0123456789abcdef';
const ORG_A = 'org-A';
const USER = 'user-1';
const calls = []; // what the handlers actually saw
const readTool = defineTool({
  name: 'readThing', description: 'reads', permission: 'coaching:read', input: z.object({ q: z.string().optional() }), output: z.object({ seen: z.string() }),
  handler: async (args, ctx) => {
    calls.push({ args, ctx });
    return { seen: `${ctx.orgId}/${ctx.userId}` };
  },
});
const writeTool = defineTool({
  name: 'writeThing', description: 'writes', permission: 'coaching:read', write: true, input: z.object({ what: z.string() }), output: z.object({}), describe: (a) => `Change ${a.what}`,
  handler: async () => {
    calls.push({ wrote: true });
    return {};
  },
});
const adminTool = defineTool({ name: 'adminThing', description: 'admin', permission: 'org:manage', input: z.object({}), output: z.object({}), handler: async () => ({}) });

let server;
let base;
let runs; // id -> stored run
let role;
const saved = {};

const run = (over = {}) => ({ _id: 'run-A', userId: USER, agent: 'cbTest', status: 'running', ...over });
const token = (over = {}) => mintRunToken({ runId: 'run-A', orgId: ORG_A, userId: USER, agent: 'cbTest', ...over });

async function post(payload, { tok = token(), secret = SECRET, path = PATH, header, raw, timestamp } = {}) {
  const text = raw ?? JSON.stringify(payload);
  const headers = { 'Content-Type': 'application/json', ...(tok ? { 'X-Agent-Run-Token': tok } : {}) };
  if (header !== null) headers['X-Service-Auth'] = header ?? sign(secret, 'POST', path, text, timestamp);
  const res = await fetch(`${base}${PATH}`, { method: 'POST', headers, body: text });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const body = (over = {}) => ({ runId: 'run-A', tool: 'readThing', args: { q: 'a' }, mode: 'execute', ...over });

describe('the agent tool call-back endpoint', () => {
beforeAll(async () => {
  Object.assign(saved, { secret: env.aiService.secret, flags: { ...env.aiService.flags }, tokenSecret: env.aiService.agentTokenSecret });
  AGENTS.cbTest = { name: 'cbTest', tools: [readTool, writeTool, adminTool] };
  const app = express();
  app.use('/internal/agent-tools', router);
  app.use(errorHandler);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  delete AGENTS.cbTest;
  Object.assign(env.aiService, { secret: saved.secret, flags: saved.flags, agentTokenSecret: saved.tokenSecret });
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  env.aiService.secret = SECRET;
  env.aiService.agentTokenSecret = '';
  env.aiService.flags = { ...env.aiService.flags, agent: true };
  calls.length = 0;
  runs = new Map([['run-A', run()], ['run-B', run({ _id: 'run-B' })]]);
  role = 'seeker';
  deps.agentRunRepository = () => ({ findByIdScoped: async (org, id) => (org === ORG_A ? runs.get(id) || null : null) });
  deps.membershipRepository = () => ({ findByOrgAndUser: async (org, user) => (org === ORG_A && user === USER && role ? { status: 'active', role } : null) });
  vi.spyOn(logger, 'info').mockImplementation(() => {});
});

describe('who may call it', () => {
  it('runs a read tool for a valid service signature and a valid run token', async () => {
    const r = await post(body());
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, data: { seen: 'org-A/user-1' }, trace: { tool: 'readThing', outcome: 'ok' } });
    expect(r.json.trace.validatedArgs).toBeUndefined();
  });

  it.each([
    ['no service signature', { header: null }],
    ['a signature made with another secret', { secret: 'another-secret-0123456789abcdefghij' }],
    ['a signature made for another path', { path: '/v1/llm/complete' }],
    ['a correctly signed request an hour old', { timestamp: Math.floor(Date.now() / 1000) - 3600 }],
    ['a correctly signed request from an hour ahead', { timestamp: Math.floor(Date.now() / 1000) + 3600 }],
    ['garbage', { header: 'not-a-signature' }],
  ])('refuses %s', async (_name, opts) => {
    const r = await post(body(), opts);
    expect(r.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('refuses a body changed after it was signed', async () => {
    const original = JSON.stringify(body());
    const header = sign(SECRET, 'POST', PATH, original);
    const r = await post(null, { raw: JSON.stringify(body({ args: { q: 'tampered' } })), header });
    expect(r.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('refuses a call without a run token', async () => {
    expect((await post(body(), { tok: null })).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('is not there at all unless the agent flag is on', async () => {
    env.aiService.flags.agent = false;
    expect((await post(body())).status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe('what the run token binds', () => {
  it("a token for run A is rejected for run B", async () => {
    const r = await post(body({ runId: 'run-B' })); // token minted for run-A
    expect(r.status).toBe(403);
    expect(calls).toHaveLength(0);
    const other = await post(body({ runId: 'run-A' }), { tok: token({ runId: 'run-B' }) });
    expect(other.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('an expired token is rejected', async () => {
    const r = await post(body(), { tok: token({ now: () => Date.now() - 3_600_000 }) });
    expect(r.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('a tampered token is rejected, whichever part was changed', async () => {
    const good = token();
    const [payload, mac] = good.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const forged = (patch) => `${Buffer.from(JSON.stringify({ ...claims, ...patch })).toString('base64url')}.${mac}`; // the old signature on new claims
    for (const patch of [{ org: 'org-B' }, { usr: 'user-2' }, { rid: 'run-B' }, { agent: 'other' }, { exp: claims.exp + 100000 }]) {
      expect((await post(body(), { tok: forged(patch) })).status).toBe(401);
    }
    expect((await post(body(), { tok: `${payload}.${mac.slice(0, -2)}AA` })).status).toBe(401);
    expect((await post(body(), { tok: `${payload}x.${mac}` })).status).toBe(401);
    expect((await post(body(), { tok: 'garbage' })).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('a token signed with another key is rejected', async () => {
    env.aiService.agentTokenSecret = 'some-other-token-key-0123456789';
    const foreign = token();
    env.aiService.agentTokenSecret = '';
    expect((await post(body(), { tok: foreign })).status).toBe(401);
  });

  it('a token for another purpose is rejected', () => {
    const key = crypto.createHmac('sha256', SECRET).update('agent-tool-token-key').digest();
    const claims = { v: 1, rid: 'run-A', org: ORG_A, usr: USER, agent: 'cbTest', purpose: 'something-else', exp: Math.floor(Date.now() / 1000) + 60 };
    const b = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const tok = `${b}.${crypto.createHmac('sha256', key).update(b).digest('base64url')}`;
    expect(() => verifyRunToken(tok)).toThrow(RunTokenError);
    expect(() => verifyRunToken(tok)).toThrow(/wrong_purpose/);
  });

  it('a token cannot outlive ten minutes whatever lifetime is asked for', () => {
    const claims = JSON.parse(Buffer.from(token({ ttlSeconds: 999_999 }).split('.')[0], 'base64url').toString());
    expect(claims.exp - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(600);
  });

  it('refuses a run that is not this user\'s, not running, or not there', async () => {
    runs.set('run-A', run({ userId: 'user-2' }));
    expect((await post(body())).status).toBe(403);
    runs.set('run-A', run({ status: 'awaiting_approval' }));
    expect((await post(body())).status).toBe(409);
    runs.set('run-A', run({ status: 'completed' }));
    expect((await post(body())).status).toBe(409);
    runs.delete('run-A');
    expect((await post(body())).status).toBe(403);
    runs.set('run-A', run({ agent: 'someoneElse' }));
    expect((await post(body())).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('a run whose record could not be written still works, bound to its own id', async () => {
    const tok = token({ runId: 'ephemeral-abc' });
    expect((await post(body({ runId: 'ephemeral-abc' }), { tok })).status).toBe(200);
    expect((await post(body({ runId: 'ephemeral-xyz' }), { tok })).status).toBe(403);
  });
});

describe('whose data a tool reads', () => {
  it('an argument naming another tenant or user is stripped; the handler runs as the token\'s tenant and user', async () => {
    const r = await post(body({ args: { q: 'a', orgId: 'org-B', userId: 'user-2', tenantId: 'org-B' } }));
    expect(r.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual({ q: 'a' }); // the input schema dropped the keys
    expect(calls[0].ctx).toMatchObject({ orgId: ORG_A, userId: USER });
    expect(r.json.data.seen).toBe('org-A/user-1');
    expect(r.json.trace.strippedArgs.sort()).toEqual(['orgId', 'tenantId', 'userId']);
  });

  it.each(['orgId', 'tenantId', 'userId', 'role'])('a request body that names %s at all is refused', async (field) => {
    const r = await post({ ...body(), [field]: 'org-B' });
    expect(r.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('the role comes from the membership, not from the request', async () => {
    role = null; // no active membership
    expect((await post(body())).status).toBe(403);
    role = 'seeker';
    expect((await post(body({ tool: 'adminThing', args: {} }))).status).toBe(403); // a seeker lacks org:manage
    expect((await post(body({ tool: 'adminThing', args: { role: 'org_admin' } }))).status).toBe(403); // saying so in the arguments changes nothing
    expect((await post(body({ tool: 'adminThing', args: { orgId: ORG_A, userId: USER, role: 'org_admin' } }))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe('bindings: what a tool needs from the server, signed into the token', () => {
  it('the handler gets the bindings the token carries', async () => {
    const tok = token({ bindings: { candidateOrgId: 'org-C', resumeId: 'res-9' } });
    const r = await post(body(), { tok });
    expect(r.status).toBe(200);
    expect(calls[0].ctx.bindings).toEqual({ candidateOrgId: 'org-C', resumeId: 'res-9' });
  });

  it('a token with none gives the handler no bindings', async () => {
    await post(body());
    expect(calls[0].ctx.bindings).toBeUndefined();
  });

  it.each(['bindings', 'bnd', 'candidateOrgId', 'resumeId'])('a request body that carries %s is refused: the service cannot set them', async (field) => {
    const r = await post({ ...body(), [field]: { candidateOrgId: 'org-B' } }, { tok: token({ bindings: { candidateOrgId: 'org-C' } }) });
    expect(r.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('bindings changed after signing are refused', async () => {
    const [claims, sig] = token({ bindings: { candidateOrgId: 'org-C' } }).split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(claims, 'base64url').toString()), bnd: { candidateOrgId: 'org-B' } })).toString('base64url');
    expect((await post(body(), { tok: `${forged}.${sig}` })).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("the hiring agent's getFullResume reads the candidate's organisation and resume named in the token, not anything in the request", async () => {
    const resumeRepository = require('../src/modules/resumes/resume.repository');
    const seen = [];
    vi.spyOn(resumeRepository, 'findByIdScoped').mockImplementation(async (orgId, id) => {
      seen.push([orgId, id]);
      return { currentVersionId: { structuredData: { summary: 'Built APIs.' } } };
    });
    role = 'recruiter';
    runs.set('run-H', run({ _id: 'run-H', agent: 'hiring' }));
    const tok = mintRunToken({ runId: 'run-H', orgId: ORG_A, userId: USER, agent: 'hiring', bindings: { candidateOrgId: 'org-C', resumeId: 'res-9' } });
    const r = await post({ runId: 'run-H', tool: 'getFullResume', args: { candidateOrgId: 'org-B', resumeId: 'other' }, mode: 'execute' }, { tok });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, data: { summary: 'Built APIs.' } });
    expect(seen).toEqual([['org-C', 'res-9']]);
  });

  it("without bindings the hiring agent's tool fails safely and reads nothing", async () => {
    const resumeRepository = require('../src/modules/resumes/resume.repository');
    const spy = vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue(null);
    role = 'recruiter';
    runs.set('run-H', run({ _id: 'run-H', agent: 'hiring' }));
    const tok = mintRunToken({ runId: 'run-H', orgId: ORG_A, userId: USER, agent: 'hiring' });
    const r = await post({ runId: 'run-H', tool: 'getFullResume', args: {}, mode: 'execute' }, { tok });
    expect(r.json.ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('read-only', () => {
  it('never executes a write tool', async () => {
    const r = await post(body({ tool: 'writeThing', args: { what: 'x' } }));
    expect(r.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('validate mode checks a write tool\'s arguments and runs no handler', async () => {
    const good = await post(body({ tool: 'writeThing', args: { what: 'x', orgId: 'org-B' }, mode: 'validate' }));
    expect(good.json).toEqual({ ok: true, args: { what: 'x' } });
    const bad = await post(body({ tool: 'writeThing', args: {}, mode: 'validate' }));
    expect(bad.json.ok).toBe(false);
    expect(bad.json.issues[0]).toMatchObject({ path: ['what'] });
    expect(calls).toHaveLength(0);
  });

  it('an unknown tool is not found', async () => {
    expect((await post(body({ tool: 'nothing' }))).status).toBe(404);
  });
});

describe('what is logged', () => {
  it('a call logs the run, the tool and the outcome, never the arguments or the result', async () => {
    await post(body({ args: { q: 'SECRET-ARGUMENT-VALUE' } }));
    const logged = JSON.stringify(logger.info.mock.calls);
    expect(logged).toContain('readThing');
    expect(logged).not.toContain('SECRET-ARGUMENT-VALUE');
    expect(logged).not.toContain('org-A/user-1');
  });
});

describe('verifyServiceAuth', () => {
  it('compares in constant time and accepts exactly the signed request', () => {
    const raw = Buffer.from('{"a":1}');
    const header = sign(SECRET, 'POST', PATH, raw);
    expect(verifyServiceAuth({ secret: SECRET, method: 'POST', path: PATH, rawBody: raw, header })).toBe(true);
    expect(verifyServiceAuth({ secret: SECRET, method: 'POST', path: PATH, rawBody: Buffer.from('{"a":2}'), header })).toBe(false);
    expect(verifyServiceAuth({ secret: SECRET, method: 'GET', path: PATH, rawBody: raw, header })).toBe(false);
    expect(verifyServiceAuth({ secret: '', method: 'POST', path: PATH, rawBody: raw, header })).toBe(false);
  });
});
});

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

// ADR 0013, group 2c: the agent step loop in the Python service, reading tenant data through the call-back into Node. The call-back
// listens on CALLBACK_PORT (the service was started with AI_NODE_CALLBACK_URL pointing at it) and serves the REAL Express app over the
// REAL database; a fake "Groq" on loopback scripts the model. The service holds its own provider key and Node another, so the
// Authorization header the fake sees says WHICH process called the model. Like the other blocks it runs three ways
// (AI_SERVICE_EXPECT = off | service | fallback).
const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const env = require('../../src/config/env');
const aiClient = require('../../src/ai/client/aiClient');
const { runAgent } = require('../../src/ai/runtime/runtime');
const { agent: coachAgent } = require('../../src/ai/agents/careerCoachAgent');
const { agent: hiringAgent } = require('../../src/ai/agents/hiringAgent');
const { agent: interviewAgent } = require('../../src/ai/agents/interviewAgent');
const { agent: learningAgent } = require('../../src/ai/agents/learningAgent');

const expected = process.env.AI_SERVICE_EXPECT || 'off';
const GROQ_PORT = Number(process.env.FAKE_GROQ_PORT || 5998);
const CALLBACK_PORT = Number(process.env.AGENT_CALLBACK_PORT || 5997);
const NODE_KEY = 'node-side-groq-key';
const SERVICE_KEY = 'service-side-groq-key';
// What the fake model says for the other agents (task E, part a). Structured agents answer with JSON text, as a real model constrained to a schema does.
const RESUME_MARKER = 'RESUME-MARKER-4471';
const GRADE = { strengths: ['Concrete example'], improvements: ['Say how it was tested'], scorePerQuestion: [{ question: 'Tell me about a service you scaled.', score: 70 }] };
const PLAN = { items: [{ title: 'Kubernetes Basics', provider: 'kubernetes.io', skill: 'Kubernetes', url: null }] };

describe('AI service agent runs with the call-back into Node (ADR 0013, group 2c)', () => {
  let harness;
  let db;
  let groq;
  let callbackServer;
  let seen; // [{ auth, text }]
  let tenants;
  const saved = {};

  const counter = async (name, labels) => {
    const metric = (await require('../../src/lib/metrics').registry.getMetricsAsJSON()).find((m) => m.name === name);
    return (metric?.values || []).filter((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val)).reduce((n, v) => n + v.value, 0);
  };

  async function seedTenant(label) {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: `Seeker ${label}` });
    await insertRaw(harness.mongoose, 'SkillGapReport', {
      orgId: u.organization.id, userId: u.user.id, targetRole: `Role of ${label}`, gaps: [{ skill: `gap-${label}`, priority: 'high' }], strengths: [], explanation: '',
    });
    return { ...u, ctx: { orgId: u.organization.id, userId: u.user.id } };
  }

  const startCallback = () =>
    new Promise((resolve) => {
      callbackServer = require('../../src/app').listen(CALLBACK_PORT, '127.0.0.1', resolve);
    });
  const stopCallback = () => new Promise((resolve) => callbackServer.close(resolve));

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    db = (name) => harness.mongoose.model(name).collection;
    tenants = { A: await seedTenant('A'), B: await seedTenant('B') };
    groq = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        const text = (body.messages || []).map((m) => m.content).join('\n');
        seen.push({ auth: req.headers.authorization, text });
        const hiring = text.includes('recruiter-facing candidate summaries');
        const message = hiring
          ? text.includes('Full resume from the tool you called')
            ? { content: `Strong fit. Resume says: ${(text.match(/RESUME-MARKER-[0-9]+/) || ['no resume'])[0]}` }
            : { content: null, tool_calls: [{ id: 'h1', type: 'function', function: { name: 'getFullResume', arguments: '{}' } }] }
          : text.includes('finished mock interview')
            ? { content: JSON.stringify(GRADE) }
            : text.includes('well-known learning resources')
              ? { content: JSON.stringify(PLAN) }
              : text.includes('Role of A')
          ? { content: 'Your gap is gap-A.' }
          : { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'getLatestSkillGap', arguments: '{}' } }] };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 6 } }));
      });
    });
    await new Promise((resolve) => groq.listen(GROQ_PORT, '127.0.0.1', resolve));
    Object.assign(saved, { provider: env.ai.provider, fallback: env.ai.fallbackProviders, key: env.ai.groq.apiKey, baseUrl: env.ai.groq.baseUrl });
    Object.assign(env.ai, { provider: 'groq', fallbackProviders: ['stub'] });
    env.ai.groq.apiKey = NODE_KEY;
    env.ai.groq.baseUrl = `http://127.0.0.1:${GROQ_PORT}/v1`;
    await startCallback();
  });
  afterAll(async () => {
    Object.assign(env.ai, { provider: saved.provider, fallbackProviders: saved.fallback });
    env.ai.groq.apiKey = saved.key;
    env.ai.groq.baseUrl = saved.baseUrl;
    await new Promise((resolve) => groq.close(resolve));
    if (callbackServer?.listening) await stopCallback();
    aiClient.resetBreakers();
    await harness.stop();
  });
  beforeEach(() => {
    seen = [];
    aiClient.resetBreakers();
  });

  const ask = (tenant) => runAgent({ agent: coachAgent, input: { message: 'Where am I weak?', history: [], retrievedContext: [], earlierSummary: null }, ctx: tenant.ctx });
  const served = () => counter('ai_service_calls_total', { capability: 'agent.run', outcome: 'success' });

  it('is configured the way this CI pass says it is', () => {
    expect(env.aiService.flags.agent).toBe(expected !== 'off');
  });

  it('a run reads the caller\'s own data through the call-back and answers; the record is written by Node', async () => {
    const before = await served();
    const result = await ask(tenants.A);
    expect(result).toMatchObject({ status: 'completed', reason: 'answered', reply: 'Your gap is gap-A.', degraded: false });
    expect(seen).toHaveLength(2); // one call asking for the tool, one answering from its result
    expect(seen[1].text).toContain('gap-A'); // the tool ran for tenant A
    expect(seen.every((s) => s.auth === (expected === 'service' ? `Bearer ${SERVICE_KEY}` : `Bearer ${NODE_KEY}`))).toBe(true);
    expect(await served()).toBe(before + (expected === 'service' ? 1 : 0));

    const run = await db('AgentRun').findOne({ _id: new harness.mongoose.Types.ObjectId(result.runId) });
    expect(run).toMatchObject({ status: 'completed', reason: 'answered', agent: 'careerCoach' });
    expect(String(run.orgId)).toBe(String(tenants.A.organization.id));
    expect(String(run.userId)).toBe(String(tenants.A.user.id));
    expect(run.steps.map((s) => s.type)).toEqual(['model', 'tool', 'model']);
    expect(run.steps.map((s) => s.index)).toEqual([0, 1, 2]);
    expect(run.steps[1]).toMatchObject({ tool: 'getLatestSkillGap', outcome: 'ok' });
    expect(run.usage).toMatchObject({ steps: 2, toolCalls: 1 });
  });

  it('another tenant\'s data never reaches the model, whichever process ran the loop', async () => {
    const result = await ask(tenants.B);
    expect(result.reply).not.toContain('gap-A');
    expect(seen.map((s) => s.text).join('\n')).not.toContain('gap-A');
    expect(seen[1].text).toContain('gap-B');
  });

  it('with the call-back unreachable the service run is abandoned and the JavaScript loop finishes it, with the same answer', async () => {
    await stopCallback();
    try {
      const degraded = () => counter('ai_service_degraded_total', { capability: 'agent.run', mode: 'fallback' });
      const before = await degraded();
      const result = await ask(tenants.A);
      expect(result).toMatchObject({ status: 'completed', reply: 'Your gap is gap-A.' });
      const run = await db('AgentRun').findOne({ _id: new harness.mongoose.Types.ObjectId(result.runId) });
      expect(run.steps.map((s) => s.type)).toEqual(['model', 'tool', 'model']); // one run's steps, not two
      expect(run.steps.filter((s) => s.type === 'model').every((s) => s.provider === 'groq')).toBe(true);
      if (expected === 'service') {
        expect(await degraded()).toBe(before + 1);
        expect(seen[0].auth).toBe(`Bearer ${SERVICE_KEY}`); // the service started the run...
        expect(seen.length).toBeGreaterThan(2); // ...and Node's own loop asked again (its model calls still go through the service's coach endpoint)
      }
    } finally {
      await startCallback();
    }
  });

  // ---- the other agents on the service (task E, part a) ------------------------------------------------------------------------------------------
  describe('the hiring, interview and learning agents', () => {
    const asId = (id) => new harness.mongoose.Types.ObjectId(String(id));
    let recruiter; // { user, organization }: the caller, in organisation R
    let candidate; // { user, organization, resumeId }: the candidate's own organisation C holds the resume

    beforeAll(async () => {
      recruiter = await createUserWithOrg(harness.mongoose, { role: 'recruiter', name: 'Recruiter R' });
      const c = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Candidate C' });
      const version = await insertRaw(harness.mongoose, 'ResumeVersion', {
        orgId: c.organization.id, resumeId: null, rawText: null,
        structuredData: { summary: `${RESUME_MARKER} built APIs`, skills: ['go'], experience: [], education: [] },
        security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
      });
      const resume = await insertRaw(harness.mongoose, 'Resume', { orgId: c.organization.id, userId: c.user.id, title: 'cv', source: 'manual', status: 'parsed', currentVersionId: version._id });
      await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
      candidate = { ...c, resumeId: resume._id };
    });

    const summarize = (bindings) =>
      runAgent({
        agent: hiringAgent,
        input: { candidateProfile: { name: 'Candidate C', email: 'private@example.test' }, matchResult: { score: 80, matchedSkills: ['go'], gapSkills: [], explanation: 'internal' } },
        ctx: { orgId: recruiter.organization.id, userId: recruiter.user.id, bindings },
      });

    it("the hiring agent reads the CANDIDATE's resume through the call-back, in the candidate's organisation, and the recruiter gets a summary", async () => {
      const before = await served();
      const result = await summarize({ candidateOrgId: String(candidate.organization.id), resumeId: String(candidate.resumeId) });
      expect(result).toMatchObject({ status: 'completed', reason: 'answered' });
      expect(result.reply).toContain(RESUME_MARKER); // the model saw the resume the tool fetched from the other organisation
      expect(seen.map((x) => x.text).join('|')).not.toContain('private@example.test'); // only the name and the match fields were ever sent
      expect(seen.map((x) => x.text).join('|')).not.toContain('internal');
      expect(await served()).toBe(before + (expected === 'service' ? 1 : 0));
      const run = await db('AgentRun').findOne({ _id: asId(result.runId) });
      expect(run).toMatchObject({ status: 'completed', agent: 'hiring' });
      expect(String(run.orgId)).toBe(String(recruiter.organization.id)); // the run belongs to the recruiter's organisation
      expect(run.steps.map((x) => x.type)).toEqual(['model', 'tool', 'model']);
      expect(run.steps[1]).toMatchObject({ tool: 'getFullResume', outcome: 'ok' });
    });

    it("a binding that names the wrong organisation finds no resume, so none of its text reaches the model", async () => {
      const result = await summarize({ candidateOrgId: String(recruiter.organization.id), resumeId: String(candidate.resumeId) });
      expect(result.status).toBe('completed');
      expect(result.reply).not.toContain(RESUME_MARKER);
      expect(seen.map((x) => x.text).join('|')).not.toContain(RESUME_MARKER);
    });

    it('the interview agent returns a grade that passes the schema, and records one run', async () => {
      const before = await served();
      const result = await runAgent({
        agent: interviewAgent,
        input: { targetRole: 'Backend Engineer', transcript: [{ role: 'assistant', text: 'Tell me about a service you scaled.' }, { role: 'user', text: 'I moved a monolith to queues.' }] },
        ctx: tenants.A.ctx,
      });
      expect(result).toMatchObject({ status: 'completed', reply: GRADE });
      expect(await served()).toBe(before + (expected === 'service' ? 1 : 0));
      const run = await db('AgentRun').findOne({ _id: asId(result.runId) });
      expect(run).toMatchObject({ status: 'completed', agent: 'interview' });
      expect(String(run.orgId)).toBe(String(tenants.A.organization.id));
    });

    it('the learning agent returns resources that pass the schema', async () => {
      const before = await served();
      const result = await runAgent({ agent: learningAgent, input: { targetRole: 'Backend Engineer', gaps: [{ skill: 'Kubernetes', priority: 'high' }] }, ctx: tenants.A.ctx });
      expect(result).toMatchObject({ status: 'completed', reply: PLAN });
      expect(await served()).toBe(before + (expected === 'service' ? 1 : 0));
    });
  });

});

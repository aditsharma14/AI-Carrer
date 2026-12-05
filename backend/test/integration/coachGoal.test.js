import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

// ADR 0013, group 2c: the coach's write tool, end to end over HTTP. The coach proposes a goal, the run pauses, the owner approves or
// rejects it, and Node executes the approved write exactly once. The model is a fake "Groq" on loopback; the Python service (when this pass
// uses it) holds its own key, so the Authorization header says which process asked the model. Runs three ways like the other
// blocks (AI_SERVICE_EXPECT = off | service | fallback); the answers and the stored records must be the same in all three.
const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, createUser, createMembership } = require('./support/factories');
const { login } = require('./support/session');
const env = require('../../src/config/env');
const aiClient = require('../../src/ai/client/aiClient');

const expected = process.env.AI_SERVICE_EXPECT || 'off';
const GROQ_PORT = Number(process.env.FAKE_GROQ_PORT || 5998);
const CALLBACK_PORT = Number(process.env.AGENT_CALLBACK_PORT || 5997);
const NODE_KEY = 'node-side-groq-key';
const SERVICE_KEY = 'service-side-groq-key';

describe('the coach saves a goal only after the owner approves it (ADR 0013, group 2c)', () => {
  let harness;
  let db;
  let groq;
  let callbackServer;
  let seen; // [{ auth, offered: [tool names] }]
  let title;
  let tenants;
  let sessions;
  const saved = {};

  const counter = async (name, labels) => {
    const metric = (await require('../../src/lib/metrics').registry.getMetricsAsJSON()).find((m) => m.name === name);
    return (metric?.values || []).filter((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val)).reduce((n, v) => n + v.value, 0);
  };
  const goals = (tenant) => db('CoachingGoal').countDocuments({ userId: tenant.user.id });
  const stored = async (sessionId) => (await db('CoachingSession').findOne({ _id: oid(sessionId) })).messages.map((m) => `${m.role}: ${m.text}`);
  const oid = (id) => new harness.mongoose.Types.ObjectId(id);

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    db = (name) => harness.mongoose.model(name).collection;
    tenants = { A: await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Seeker A' }), B: await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Seeker B' }) };
    // A colleague in the SAME organization as A, even an org_admin: tenant scoping alone does not stop them, only ownership does.
    const colleagueUser = await createUser(harness.mongoose, { name: 'Colleague A' });
    await createMembership(harness.mongoose, { orgId: tenants.A.organization.id, userId: colleagueUser.id, role: 'org_admin' });
    tenants.C = { user: colleagueUser, organization: tenants.A.organization };
    sessions = { A: await login(harness, tenants.A), B: await login(harness, tenants.B), C: await login(harness, tenants.C) };
    groq = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        const text = (body.messages || []).map((m) => m.content).join('\n');
        seen.push({ auth: req.headers.authorization, offered: (body.tools || []).map((t) => t.function?.name || t.name) });
        let message;
        if (text.includes('goalId')) message = { content: 'I saved your goal.' };
        else if (text.includes('rejected_by_user')) message = { content: 'Understood, I did not save it.' };
        else message = { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'saveGoal', arguments: JSON.stringify({ title, why: 'it matters' }) } }] };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 6 } }));
      });
    });
    await new Promise((resolve) => groq.listen(GROQ_PORT, '127.0.0.1', resolve));
    Object.assign(saved, { provider: env.ai.provider, fallback: env.ai.fallbackProviders, key: env.ai.groq.apiKey, baseUrl: env.ai.groq.baseUrl });
    Object.assign(env.ai, { provider: 'groq', fallbackProviders: ['stub'] });
    env.ai.groq.apiKey = NODE_KEY;
    env.ai.groq.baseUrl = `http://127.0.0.1:${GROQ_PORT}/v1`;
    await new Promise((resolve) => {
      callbackServer = require('../../src/app').listen(CALLBACK_PORT, '127.0.0.1', resolve);
    });
  });
  afterAll(async () => {
    Object.assign(env.ai, { provider: saved.provider, fallbackProviders: saved.fallback });
    env.ai.groq.apiKey = saved.key;
    env.ai.groq.baseUrl = saved.baseUrl;
    await new Promise((resolve) => groq.close(resolve));
    await new Promise((resolve) => callbackServer.close(resolve));
    aiClient.resetBreakers();
    await harness.stop();
  });
  beforeEach(() => {
    seen = [];
    title = `Goal ${Math.random().toString(36).slice(2, 8)}`;
    aiClient.resetBreakers();
  });

  // The user asks; returns the pending run the coach paused on.
  async function propose(session) {
    const created = await session.request('POST', '/coaching/sessions');
    const sent = await session.request('POST', `/coaching/sessions/${created.body.id}/messages`, { body: { message: 'Please save a goal for me.' } });
    return { sent, sessionId: created.body.id };
  }
  const decide = (session, runId, decision) => session.request('POST', `/agent-runs/${runId}/decision`, { body: { decision } });
  const expectedAuth = () => (expected === 'service' ? `Bearer ${SERVICE_KEY}` : `Bearer ${NODE_KEY}`);

  it('is configured the way this CI pass says it is', () => {
    expect(env.aiService.flags.agent).toBe(expected !== 'off');
  });

  it('proposes, pauses, and writes nothing until approved; the approval writes the goal once and the run completes', async () => {
    const calls = () => counter('ai_service_calls_total', { capability: 'agent.run', outcome: 'success' });
    const before = await calls();
    const { sent, sessionId } = await propose(sessions.A);
    expect(sent.status).toBe(200);
    expect(sent.body.pendingRun).toMatchObject({ tool: 'saveGoal', description: `Save the goal "${title}" (it matters)` });
    expect(sent.body.message).toContain(title);
    expect(await goals(tenants.A)).toBe(0); // nothing is written while the run waits
    expect(seen[0].offered).toContain('saveGoal'); // the write tool was offered to the model
    expect(seen.every((s) => s.auth === expectedAuth())).toBe(true);

    const runId = sent.body.pendingRun.runId;
    const paused = await db('AgentRun').findOne({ _id: oid(runId) });
    expect(paused).toMatchObject({ status: 'awaiting_approval', agent: 'careerCoach' });
    expect(paused.steps.map((s) => s.type)).toEqual(['model', 'tool']);
    expect(paused.steps[1]).toMatchObject({ outcome: 'awaiting_approval', write: true });

    const approved = await decide(sessions.A, runId, 'approve');
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: 'completed', reply: 'I saved your goal.' });
    expect(await goals(tenants.A)).toBe(1);
    const goal = await db('CoachingGoal').findOne({ userId: oid(tenants.A.user.id), title });
    expect(String(goal.orgId)).toBe(String(tenants.A.organization.id));
    expect(goal.why).toBe('it matters');

    const done = await db('AgentRun').findOne({ _id: oid(runId) });
    expect(done.steps.map((s) => s.type)).toEqual(['model', 'tool', 'approval', 'tool', 'model']);
    expect(done.steps.map((s) => s.index)).toEqual([0, 1, 2, 3, 4]);
    expect(done.steps[2]).toMatchObject({ decision: 'approve', by: String(tenants.A.user.id) });
    expect(done.steps[3]).toMatchObject({ tool: 'saveGoal', outcome: 'ok', write: true });
    expect(done.pending).toBeNull();
    expect(seen.every((s) => s.auth === expectedAuth())).toBe(true); // the resumed loop ran in the same process as the first half
    expect(await calls()).toBe(before + (expected === 'service' ? 2 : 0)); // the first half and the resume
    // the stored conversation: the question, the proposal, and then the reply to the decision
    expect(await stored(sessionId)).toEqual(['user: Please save a goal for me.', expect.stringContaining(`assistant: I can do this for you, if you approve: Save the goal "${title}"`), 'assistant: I saved your goal.']);
  });

  it('a rejected proposal writes nothing and the run tells the model', async () => {
    const { sent, sessionId } = await propose(sessions.A);
    const runId = sent.body.pendingRun.runId;
    const before = await goals(tenants.A);
    const rejected = await decide(sessions.A, runId, 'reject');
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ status: 'completed', reply: 'Understood, I did not save it.' });
    expect(await goals(tenants.A)).toBe(before);
    const done = await db('AgentRun').findOne({ _id: oid(runId) });
    expect(done.steps.map((s) => s.type)).toEqual(['model', 'tool', 'approval', 'model']);
    expect(done.steps[2]).toMatchObject({ decision: 'reject' });
    expect((await stored(sessionId)).slice(-1)).toEqual(['assistant: Understood, I did not save it.']);
  });

  it('a second approval is a no-op (409) and writes nothing more; two at the same moment write once', async () => {
    const { sent, sessionId } = await propose(sessions.A);
    const runId = sent.body.pendingRun.runId;
    const before = await goals(tenants.A);
    const [one, two] = await Promise.all([decide(sessions.A, runId, 'approve'), decide(sessions.A, runId, 'approve')]);
    expect([one.status, two.status].sort()).toEqual([200, 409]);
    expect(await goals(tenants.A)).toBe(before + 1);
    expect((await decide(sessions.A, runId, 'approve')).status).toBe(409);
    expect((await decide(sessions.A, runId, 'reject')).status).toBe(409);
    expect(await goals(tenants.A)).toBe(before + 1);
    expect(await db('AgentRun').countDocuments({ _id: oid(runId), 'steps.type': 'approval' })).toBe(1);
    expect((await stored(sessionId)).filter((m) => m === 'assistant: I saved your goal.')).toHaveLength(1); // the reply is stored once, not once per request
  });

  it('another user cannot decide it, from another organization or from the same one (even an org_admin): refused as not found, nothing written, and the owner can still approve', async () => {
    const { sent, sessionId } = await propose(sessions.A);
    const runId = sent.body.pendingRun.runId;
    const before = await goals(tenants.A);
    const messagesBefore = await stored(sessionId);
    for (const decision of ['approve', 'reject']) {
      expect((await decide(sessions.B, runId, decision)).status).toBe(404); // another organization
      expect((await decide(sessions.C, runId, decision)).status).toBe(404); // a colleague in the same organization
    }
    expect(await goals(tenants.A)).toBe(before);
    expect(await goals(tenants.B)).toBe(0);
    expect(await goals(tenants.C)).toBe(0);
    expect(await stored(sessionId)).toEqual(messagesBefore); // a refused decision adds nothing to the conversation
    expect(await db('AgentRun').findOne({ _id: oid(runId) })).toMatchObject({ status: 'awaiting_approval' }); // still waiting for its owner
    expect((await decide(sessions.A, runId, 'approve')).status).toBe(200);
    expect(await goals(tenants.A)).toBe(before + 1);
  });
});

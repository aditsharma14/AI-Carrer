import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// AGT-01 over a real database: every tool is tenant-bound, and every run writes its AgentRun.
describe('agent runtime on a real database (AGT-01, AI-02)', () => {
  let harness;
  let db;
  let tools;
  let executeTool;
  let tenants; // { A, B }: each a seeker with a resume, a skill-gap report and a learning rec
  let recruiter;

  const exec = (tool, args, ctx) => executeTool(tool, args, ctx, { timeoutMs: 5000, retries: 0 });

  async function seedTenant(label) {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: `Seeker ${label}` });
    const version = await insertRaw(harness.mongoose, 'ResumeVersion', {
      orgId: u.organization.id,
      resumeId: null,
      rawText: null,
      structuredData: { summary: `Summary of tenant ${label}`, skills: [`skill-${label}`], experience: [], education: [] },
      security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
    });
    const resume = await insertRaw(harness.mongoose, 'Resume', { orgId: u.organization.id, userId: u.user.id, title: `${label} CV`, source: 'manual', status: 'parsed', currentVersionId: version._id });
    await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    const report = await insertRaw(harness.mongoose, 'SkillGapReport', {
      orgId: u.organization.id,
      userId: u.user.id,
      targetRole: `Role of ${label}`,
      gaps: [{ skill: `gap-${label}`, priority: 'high' }],
      strengths: [],
      explanation: '',
    });
    await insertRaw(harness.mongoose, 'LearningRec', {
      orgId: u.organization.id,
      userId: u.user.id,
      skillGapReportId: report._id,
      items: [{ title: `Course of ${label}`, provider: 'p', skill: 'x', url: null }],
    });
    return { ...u, version, resume, report, ctx: { orgId: u.organization.id, userId: u.user.id, role: 'seeker' } };
  }

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    db = (name) => harness.mongoose.model(name).collection;
    ({ executeTool } = require('../../src/ai/runtime/tool'));
    tools = {
      ...require('../../src/ai/agents/careerCoachAgent').tools,
      ...require('../../src/ai/agents/interviewAgent').tools,
      ...require('../../src/ai/agents/learningAgent').tools,
      ...require('../../src/ai/agents/hiringAgent').tools,
    };
    tenants = { A: await seedTenant('A'), B: await seedTenant('B') };
    const seed = await createUserWithOrg(harness.mongoose, { role: 'recruiter', name: 'Rita' });
    recruiter = { seed, ctx: { orgId: seed.organization.id, userId: seed.user.id, role: 'recruiter' } };
  });
  afterAll(async () => {
    await harness.stop();
  });

  describe('every tool is bound to the caller\'s tenant; arguments naming another tenant are ignored', () => {
    const other = (t) => ({ orgId: String(t.organization.id), userId: String(t.user.id), resumeId: String(t.resume._id), candidateOrgId: String(t.organization.id) });

    it('getLatestSkillGap', async () => {
      for (const [mine, theirs] of [['A', 'B'], ['B', 'A']]) {
        const res = await exec(tools.getLatestSkillGap, other(tenants[theirs]), tenants[mine].ctx);
        expect(res.ok).toBe(true);
        expect(res.data.targetRole).toBe(`Role of ${mine}`);
        expect(JSON.stringify(res.data)).not.toContain(`of ${theirs}`);
        expect(res.trace.strippedArgs).toEqual(expect.arrayContaining(['orgId', 'userId']));
      }
    });

    it('getResumeSummary', async () => {
      for (const [mine, theirs] of [['A', 'B'], ['B', 'A']]) {
        const res = await exec(tools.getResumeSummary, other(tenants[theirs]), tenants[mine].ctx);
        expect(res.data).toBe(`Summary of tenant ${mine}`);
      }
    });

    it('getPreviousRecommendations', async () => {
      for (const [mine, theirs] of [['A', 'B'], ['B', 'A']]) {
        const res = await exec(tools.getPreviousRecommendations, other(tenants[theirs]), tenants[mine].ctx);
        expect(res.data).toEqual([`Course of ${mine}`]);
      }
    });

    it('getFullResume reads the resume the SERVER bound, whatever the model asks for', async () => {
      const bound = (t) => ({ ...recruiter.ctx, bindings: { candidateOrgId: t.organization.id, resumeId: t.resume._id } });
      const forA = await exec(tools.getFullResume, other(tenants.B), bound(tenants.A));
      expect(forA.data.summary).toBe('Summary of tenant A');
      const forB = await exec(tools.getFullResume, other(tenants.A), bound(tenants.B));
      expect(forB.data.summary).toBe('Summary of tenant B');
    });

    it('saveLearningPlan writes into the caller\'s tenant and the bound report, whatever the arguments say', async () => {
      const item = { title: 'Plan course', provider: 'p', skill: 's', url: 'https://example.test/x' };
      const res = await exec(tools.saveLearningPlan, { items: [item], orgId: String(tenants.A.organization.id), skillGapReportId: String(tenants.A.report._id) }, { ...tenants.B.ctx, bindings: { skillGapReportId: tenants.B.report._id } });
      expect(res.ok).toBe(true);
      const saved = await db('LearningRec').findOne({ 'items.title': 'Plan course' });
      expect(String(saved.orgId)).toBe(String(tenants.B.organization.id));
      expect(String(saved.userId)).toBe(String(tenants.B.user.id));
      expect(String(saved.skillGapReportId)).toBe(String(tenants.B.report._id));
      expect(await db('LearningRec').countDocuments({ orgId: tenants.A.organization.id, 'items.title': 'Plan course' })).toBe(0);
    });

    it('saveLearningPlan refuses a javascript: URL', async () => {
      const res = await exec(tools.saveLearningPlan, { items: [{ title: 't', provider: 'p', skill: 's', url: 'javascript:alert(1)' }] }, { ...tenants.A.ctx, bindings: { skillGapReportId: tenants.A.report._id } });
      expect(res.ok).toBe(false);
      expect(res.error.code).toBe('invalid_arguments');
    });
  });

  describe('AgentRun is written with every step', () => {
    let session;
    beforeAll(async () => {
      session = await login(harness, tenants.A);
    });

    it('a coaching turn records a completed run with its model step and provenance', async () => {
      const created = await session.request('POST', '/coaching/sessions');
      const sent = await session.request('POST', `/coaching/sessions/${created.body.id}/messages`, { body: { message: 'What should I learn next?' } });
      expect(sent.status).toBe(200);
      const run = await db('AgentRun').findOne({ agent: 'careerCoach', userId: tenants.A.user.id });
      expect(run).toMatchObject({ status: 'completed', reason: 'answered' });
      expect(String(run.orgId)).toBe(String(tenants.A.organization.id));
      expect(run.steps.length).toBeGreaterThan(0);
      expect(run.steps[0]).toMatchObject({ type: 'model', promptVersion: 'careerCoach.v2', provider: 'stub' });
      expect(run.usage.steps).toBe(run.steps.filter((s) => s.type === 'model').length);
      expect(run.budget.maxSteps).toBeGreaterThan(0);
      expect(run.startedAt).toBeTruthy();
      expect(run.finishedAt).toBeTruthy();
    });

    it('a write run pauses, records the pending action, and writes nothing until approved', async () => {
      const before = await db('LearningRec').countDocuments({ orgId: tenants.A.organization.id });
      const res = await session.request('POST', '/learning/plans', { body: { skillGapReportId: String(tenants.A.report._id) } });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('awaiting_approval');
      expect(res.body.pending.description).toMatch(/Save a learning plan with 1 resource/);
      expect(await db('LearningRec').countDocuments({ orgId: tenants.A.organization.id })).toBe(before); // nothing written yet

      const paused = await db('AgentRun').findOne({ _id: new harness.mongoose.Types.ObjectId(res.body.runId) });
      expect(paused.status).toBe('awaiting_approval');
      expect(paused.steps.map((s) => s.type)).toEqual(['model', 'tool']);
      expect(paused.steps[1]).toMatchObject({ outcome: 'awaiting_approval', write: true });

      // another user cannot decide it
      const intruder = await login(harness, tenants.B);
      expect((await intruder.request('POST', `/agent-runs/${res.body.runId}/decision`, { body: { decision: 'approve' } })).status).toBe(404);
      expect(await db('LearningRec').countDocuments({ orgId: tenants.A.organization.id })).toBe(before);

      const approved = await session.request('POST', `/agent-runs/${res.body.runId}/decision`, { body: { decision: 'approve' } });
      expect(approved.status).toBe(200);
      expect(approved.body).toMatchObject({ status: 'completed', reason: 'answered' });
      expect(await db('LearningRec').countDocuments({ orgId: tenants.A.organization.id })).toBe(before + 1);

      const done = await db('AgentRun').findOne({ _id: paused._id });
      expect(done.steps.map((s) => s.type)).toEqual(['model', 'tool', 'approval', 'tool', 'model']);
      expect(done.steps[2]).toMatchObject({ decision: 'approve' });
      expect(done.pending).toBeNull();

      // a second decision finds nothing waiting
      expect((await session.request('POST', `/agent-runs/${res.body.runId}/decision`, { body: { decision: 'approve' } })).status).toBe(409);
      expect(await db('LearningRec').countDocuments({ orgId: tenants.A.organization.id })).toBe(before + 1);
    });

    it('a rejected write is never written', async () => {
      const before = await db('LearningRec').countDocuments({ orgId: tenants.A.organization.id });
      const res = await session.request('POST', '/learning/plans', { body: {} });
      const rejected = await session.request('POST', `/agent-runs/${res.body.runId}/decision`, { body: { decision: 'reject' } });
      expect(rejected.status).toBe(200);
      expect(rejected.body.status).toBe('completed');
      expect(await db('LearningRec').countDocuments({ orgId: tenants.A.organization.id })).toBe(before);
    });

    it('the interview and hiring agents also record their runs', async () => {
      const { evaluateSession } = require('../../src/ai/agents/interviewAgent');
      const { summarizeCandidate } = require('../../src/ai/agents/hiringAgent');
      await evaluateSession({ orgId: tenants.A.organization.id, userId: tenants.A.user.id, targetRole: 'Dev', transcript: [{ role: 'assistant', text: 'Q?' }, { role: 'user', text: 'My answer with several words in it' }] });
      await summarizeCandidate({
        orgId: recruiter.seed.organization.id,
        userId: recruiter.seed.user.id,
        candidateProfile: { name: 'Ada' },
        matchResult: { score: 80, matchedSkills: ['react'], gapSkills: [] },
        candidateOrgId: tenants.A.organization.id,
        resumeId: tenants.A.resume._id,
      });
      expect(await db('AgentRun').countDocuments({ agent: 'interview', status: 'completed' })).toBe(1);
      const hiring = await db('AgentRun').findOne({ agent: 'hiring' });
      expect(String(hiring.orgId)).toBe(String(recruiter.seed.organization.id)); // the recruiter's tenant, not the candidate's
      expect(hiring.status).toBe('completed');
    });

    it('GET /agent-runs/:id returns a run to its owner and to an org_admin of its org, and to nobody else', async () => {
      const run = await db('AgentRun').findOne({ agent: 'careerCoach', userId: tenants.A.user.id });
      const id = String(run._id);
      const owner = await session.request('GET', `/agent-runs/${id}`);
      expect(owner.status).toBe(200);
      expect(owner.body).toMatchObject({ id, agent: 'careerCoach', status: 'completed' });
      expect(owner.body.steps[0]).toMatchObject({ type: 'model' });

      // another user in ANOTHER org: 404, the same as a run that does not exist
      const other = await login(harness, tenants.B);
      expect((await other.request('GET', `/agent-runs/${id}`)).status).toBe(404);
      expect((await other.request('GET', `/agent-runs/${new harness.mongoose.Types.ObjectId()}`)).status).toBe(404);

      // another user in the SAME org, not an admin: 404
      const { createUser, createMembership } = require('./support/factories');
      const colleague = await createUser(harness.mongoose, { password: 'a-long-enough-password', name: 'Colleague' });
      await createMembership(harness.mongoose, { orgId: tenants.A.organization.id, userId: colleague.id, role: 'seeker' });
      const peer = await login(harness, { user: colleague, organization: tenants.A.organization });
      expect((await peer.request('GET', `/agent-runs/${id}`)).status).toBe(404);

      // an org_admin of the org can read it
      const adminUser = await createUser(harness.mongoose, { password: 'a-long-enough-password', name: 'Admin' });
      await createMembership(harness.mongoose, { orgId: tenants.A.organization.id, userId: adminUser.id, role: 'org_admin' });
      const admin = await login(harness, { user: adminUser, organization: tenants.A.organization });
      expect((await admin.request('GET', `/agent-runs/${id}`)).status).toBe(200);
    });

    it('replaying a stored run reproduces its tool-call sequence and ending', async () => {
      const { replayRun } = require('../../src/ai/runtime/replay');
      const { getAgent } = require('../../src/ai/agents');
      const res = await session.request('POST', '/learning/plans', { body: { skillGapReportId: String(tenants.A.report._id) } });
      const approved = await session.request('POST', `/agent-runs/${res.body.runId}/decision`, { body: { decision: 'approve' } });
      expect(approved.status).toBe(200);
      const stored = await db('AgentRun').findOne({ _id: new harness.mongoose.Types.ObjectId(res.body.runId) });
      const replay = await replayRun({ agent: getAgent(stored.agent), run: stored, ctx: tenants.A.ctx });
      expect(replay.differences).toEqual([]);
      expect(replay.match).toBe(true);
      expect(replay.expected.asked.length).toBeGreaterThan(0);
    });

    it('/metrics reports the runs, steps and tool calls', async () => {
      const { registry } = require('../../src/lib/metrics');
      const text = await registry.metrics();
      expect(text).toMatch(/agent_runs_total\{agent="careerCoach",status="completed",reason="answered"\} [1-9]/);
      expect(text).toMatch(/agent_run_steps_count\{agent="careerCoach"\} [1-9]/);
      expect(text).toMatch(/agent_approval_waits_total\{agent="learningPlan"\} [1-9]/);
      expect(text).toMatch(/agent_tool_calls_total\{agent="learningPlan",tool="saveLearningPlan",outcome="ok"\} [1-9]/);
    });

    it('has a 30-day TTL index', async () => {
      const indexes = await db('AgentRun').indexes();
      const ttl = indexes.find((i) => i.expireAfterSeconds);
      expect(ttl.expireAfterSeconds).toBe(30 * 24 * 60 * 60);
    });
  });
});

import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// RAG-01 / PERF-01, group 2: retrieval as the product uses it. Real MongoDB and Redis; the
// only thing replaced is the embedding provider call, where a test counts or fails it.
describe('retrieval in the product (RAG-01, PERF-01)', () => {
  let harness;
  let db;
  let aiClient;
  let store;
  let embedOwner;
  let chunkResumeVersion;
  let chunkJob;
  let recruiter; // { seed, session }
  let jobA; // recruiter's job
  let jobB; // recruiter's other job
  let rivalJob; // a job in another organization
  let candidates;
  let uniq = 0;
  const unique = (words) => `${words} zq${Date.now().toString(36)}${++uniq}`; // a fresh query: never a cached vector

  async function seedCandidate({ name, summary, skills, description, applyTo, embed = true }) {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker', name });
    const version = await insertRaw(harness.mongoose, 'ResumeVersion', {
      orgId: u.organization.id,
      resumeId: null,
      rawText: null,
      structuredData: { summary, skills, experience: [{ title: 'Engineer', company: 'Acme', startDate: '2020', description }], education: [] },
      security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
    });
    const resume = await insertRaw(harness.mongoose, 'Resume', { orgId: u.organization.id, userId: u.user.id, title: `${name} CV`, source: 'manual', status: 'parsed', currentVersionId: version._id });
    await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    if (embed) await embedOwner({ orgId: u.organization.id, ownerType: 'resumeVersion', ownerId: version._id, chunks: chunkResumeVersion(version) }, { store });
    let application = null;
    if (applyTo) {
      application = await insertRaw(harness.mongoose, 'Application', {
        orgId: applyTo.orgId,
        jobId: applyTo.jobId,
        candidateUserId: u.user.id,
        candidateOrgId: u.organization.id,
        resumeId: resume._id,
        status: 'applied',
        statusHistory: [{ from: null, to: 'applied', by: u.user.id, at: new Date() }],
      });
    }
    return { ...u, version, resume, application };
  }

  const seedJob = async (owner, over = {}) => {
    const job = await insertRaw(harness.mongoose, 'Job', {
      orgId: owner.organization.id,
      createdBy: owner.user.id,
      title: 'Frontend Engineer',
      location: 'Remote',
      description: 'Build React and TypeScript interfaces for our product',
      requirements: { skills: ['react', 'typescript'] },
      status: 'open',
      applicantCount: 0,
      ...over,
    });
    return job;
  };
  const embedJobNow = (job) => embedOwner({ orgId: job.orgId, ownerType: 'job', ownerId: job._id, chunks: chunkJob(job) }, { store });

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    db = (name) => harness.mongoose.model(name).collection;
    aiClient = require('../../src/ai/client/aiClient');
    store = require('../../src/modules/retrieval/vectorStore.instance');
    ({ embedOwner } = require('../../src/modules/retrieval/embedOwner'));
    ({ chunkResumeVersion, chunkJob } = require('../../src/ai/rag/chunking'));

    const seed = await createUserWithOrg(harness.mongoose, { role: 'recruiter', name: 'Rita Recruiter' });
    recruiter = { seed, session: await login(harness, seed) };
    jobA = await seedJob(seed);
    jobB = await seedJob(seed, { title: 'Data Engineer', description: 'Build data pipelines in Python', requirements: { skills: ['python'] } });

    const rival = await createUserWithOrg(harness.mongoose, { role: 'recruiter', name: 'Rival Recruiter' });
    rivalJob = await seedJob(rival);

    const apply = (job) => ({ orgId: seed.organization.id, jobId: job._id });
    candidates = {
      react: await seedCandidate({ name: 'Ada React', summary: 'Frontend engineer who loves interfaces', skills: ['react', 'typescript'], description: 'built react dashboards with typescript', applyTo: apply(jobA) }),
      python: await seedCandidate({ name: 'Pat Python', summary: 'Data engineer', skills: ['python', 'sql'], description: 'built python data pipelines and sql reports', applyTo: apply(jobB) }),
      // Strong React resume, embedded, but applied only to ANOTHER organization's job.
      outsider: await seedCandidate({ name: 'Olive Outsider', summary: 'Frontend engineer', skills: ['react', 'typescript'], description: 'react and typescript expert with a decade of react experience', applyTo: { orgId: rival.organization.id, jobId: rivalJob._id } }),
      // Applied here but not embedded yet.
      fresh: await seedCandidate({ name: 'Fran Fresh', summary: 'React developer', skills: ['react'], description: 'react widgets', applyTo: apply(jobA), embed: false }),
    };
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await harness.stop();
  });

  const search = (params, session = recruiter.session) => session.request('GET', `/candidates/search?${new URLSearchParams(params)}`);
  const names = (res) => res.body.items.map((i) => i.name);

  describe('recruiter candidate search', () => {
    it('finds applicants by meaning and text, never a candidate who did not apply to this organization', async () => {
      const res = await search({ q: unique('react typescript') });
      expect(res.status).toBe(200);
      expect(names(res)).toContain('Ada React');
      expect(names(res)).toContain('Fran Fresh'); // not embedded, still found lexically
      expect(names(res)).not.toContain('Olive Outsider'); // strongest React resume of all, but applied elsewhere
      expect(res.body.searched).toBe(3); // Ada, Pat, Fran: the outsider is not even in the pool
    });

    it('does not find the outsider however the query is written, and not by asking for their job', async () => {
      for (const q of ['Olive Outsider', 'react and typescript expert with a decade of react experience']) {
        const res = await search({ q: unique(q) });
        expect(names(res)).not.toContain('Olive Outsider');
      }
      expect((await search({ q: unique('react'), jobId: String(rivalJob._id) })).status).toBe(404); // another org's job: not found
    });

    it('a jobId narrows the pool to that job\'s applicants', async () => {
      const res = await search({ q: unique('react python'), jobId: String(jobA._id) });
      expect(res.status).toBe(200);
      expect(names(res)).not.toContain('Pat Python');
      expect(res.body.searched).toBe(2);
    });

    it('makes exactly one embedding call for the query and none for stored documents; a repeat is cached', async () => {
      const embed = vi.spyOn(aiClient, 'embed');
      const embedMany = vi.spyOn(aiClient, 'embedMany');
      const q = unique('react developer');

      const first = await search({ q });
      expect(first.status).toBe(200);
      expect(first.body.mode).toBe('hybrid');
      expect(embed).toHaveBeenCalledTimes(1);
      expect(embed.mock.calls[0][1]).toMatchObject({ inputType: 'query' });
      expect(embedMany).not.toHaveBeenCalled();

      await search({ q }); // same query again
      expect(embed).toHaveBeenCalledTimes(1);
      expect(embedMany).not.toHaveBeenCalled();
    });

    it('degrades to lexical results, flagged, when the embedding provider is down; it does not error', async () => {
      vi.spyOn(aiClient, 'embed').mockRejectedValue(new Error('provider unreachable'));
      const res = await search({ q: unique('react typescript') });
      expect(res.status).toBe(200);
      expect(res.body.mode).toBe('lexical');
      expect(res.body.degraded).toEqual({ semantic: false, reason: 'embedding_unavailable' });
      expect(names(res)).toContain('Ada React');
      expect(names(res)).not.toContain('Olive Outsider');
    });

    it('says how many applicants have no vectors yet, and still finds them by text', async () => {
      const res = await search({ q: unique('react widgets') });
      expect(res.body.unindexed).toBe(1);
      const fran = res.body.items.find((i) => i.name === 'Fran Fresh');
      expect(fran).toBeTruthy();
      expect(fran.signals.vectorRank).toBeNull();
      expect(fran.signals.lexicalRank).toBeGreaterThan(0);
    });

    it('every piece of evidence resolves to a stored chunk, and its spans point at query words', async () => {
      const q = unique('react typescript dashboards');
      const res = await search({ q });
      const ada = res.body.items.find((i) => i.name === 'Ada React');
      expect(ada.evidence.length).toBeGreaterThan(0);
      for (const item of ada.evidence) {
        const [ownerId, chunkIndex] = item.chunkId.split(':');
        expect(ownerId).toBe(String(candidates.react.version._id));
        const row = await db('Embedding').findOne({ ownerId: candidates.react.version._id, chunkIndex: Number(chunkIndex) });
        expect(row, `chunk ${item.chunkId} is stored`).toBeTruthy();
        expect(row.text).toBe(item.text);
        for (const span of item.spans) expect(['react', 'typescript', 'dashboards']).toContain(item.text.slice(span.start, span.end).toLowerCase());
      }
      expect(ada.matchedSkills).toEqual(expect.arrayContaining(['react', 'typescript']));
      expect(ada.evidence.some((e) => e.spans.length > 0)).toBe(true);
    });

    it('is recorded in the audit log without the query text', async () => {
      const q = unique('secret-search-words');
      await search({ q });
      const entry = await db('AuditLog').findOne({ action: 'candidate.searched' });
      expect(entry).toBeTruthy();
      expect(JSON.stringify(entry)).not.toContain('secret-search-words');
    });

    it('needs the candidate:view permission and a valid query', async () => {
      const seeker = await login(harness, candidates.react);
      expect((await search({ q: 'react' }, seeker)).status).toBe(403);
      expect((await search({})).status).toBe(400);
      expect((await search({ q: 'x' })).status).toBe(400);
      expect((await search({ q: 'react', jobId: 'nope' })).status).toBe(400);
    });
  });

  describe('seeker job matching reads stored vectors', () => {
    let seeker;
    let openJob;
    let newJob;

    beforeAll(async () => {
      const u = await seedCandidate({ name: 'Sam Seeker', summary: 'Frontend engineer', skills: ['react', 'typescript'], description: 'react and typescript interfaces' });
      seeker = await login(harness, u);
      openJob = jobA;
      await embedJobNow(openJob);
      // A job that has just been posted: open, but with no vectors yet.
      newJob = await seedJob(recruiter.seed, { title: 'Brand new React role', description: 'React and TypeScript work, posted a moment ago', requirements: { skills: ['react'] } });
    });

    it('makes no embedding call for the page, scores from vectors, and flags keyword-only jobs', async () => {
      const embed = vi.spyOn(aiClient, 'embed');
      const embedMany = vi.spyOn(aiClient, 'embedMany');
      const res = await seeker.request('GET', '/jobs/matches');
      expect(res.status).toBe(200);
      expect(embed).not.toHaveBeenCalled();
      expect(embedMany).not.toHaveBeenCalled();

      const byId = new Map(res.body.items.map((j) => [j.id, j]));
      expect(byId.get(String(openJob._id)).scoreMethod).toBe('semantic');
      expect(byId.get(String(newJob._id)).scoreMethod).toBe('keyword');
      expect(byId.get(String(newJob._id)).matchScore).toBe(100); // the resume lists its one required skill
      expect(res.body.degraded).toBe(true);
    });

    it('queues the missing job embedding, and the next look is semantic, still with no embedding call', async () => {
      await seeker.request('GET', '/jobs/matches'); // asks for newJob's embedding
      let queued = null;
      for (let i = 0; i < 40 && !queued; i++) {
        queued = await db('AiJob').findOne({ type: 'embed-job', 'payload.jobId': String(newJob._id) });
        if (!queued) await new Promise((r) => setTimeout(r, 50));
      }
      expect(queued, 'an embed-job was queued for the job without vectors').toBeTruthy();

      await embedJobNow(newJob); // what the worker does
      const embed = vi.spyOn(aiClient, 'embed');
      const embedMany = vi.spyOn(aiClient, 'embedMany');
      const res = await seeker.request('GET', '/jobs/matches');
      expect(res.body.items.find((j) => j.id === String(newJob._id)).scoreMethod).toBe('semantic');
      expect(embed).not.toHaveBeenCalled();
      expect(embedMany).not.toHaveBeenCalled();
    });

    it('the single-job match also reads stored vectors', async () => {
      const embed = vi.spyOn(aiClient, 'embed');
      const res = await seeker.request('GET', `/jobs/${openJob._id}/match`);
      expect(res.status).toBe(200);
      expect(res.body.scoreMethod).toBe('semantic');
      expect(res.body.matchedSkills).toEqual(expect.arrayContaining(['react', 'typescript']));
      expect(embed).not.toHaveBeenCalled();
    });
  });
  // AI-05: the score a person sees is calibrated when a calibration for the current embedding model
  // exists, with the raw score alongside; a keyword-only score is never calibrated.
  describe('calibrated match scores (AI-05)', () => {
    const PLATT = { a: 0.2, b: -10 };
    const platt = (raw) => Math.round(100 / (1 + Math.exp(-(PLATT.a * raw + PLATT.b))));
    let file;
    let seeker;
    let calibrateModule;

    beforeAll(async () => {
      const fs = require('node:fs');
      const os = require('node:os');
      const path = require('node:path');
      const env = require('../../src/config/env');
      calibrateModule = require('../../src/ai/calibration/calibrate');
      file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'calib-')), 'match-calibration.json');
      const metrics = { n: 10, cvBrier: 0.1, cvEce: 0.1, rawBrier: 0.2, rawEce: 0.2 };
      fs.writeFileSync(
        file,
        JSON.stringify({
          schemaVersion: 1,
          generatedAt: '2026-12-04',
          dataVersion: 'test',
          embedding: { provider: env.ai.embeddingProvider, model: env.ai.embeddingModel },
          models: { semantic: { method: 'platt', params: PLATT, metrics }, pairwise: { method: 'platt', params: PLATT, metrics } },
        })
      );
      const u = await seedCandidate({ name: 'Cal Seeker', summary: 'Frontend engineer', skills: ['react', 'typescript'], description: 'react and typescript interfaces' });
      seeker = await login(harness, u);
      await embedJobNow(jobA);
    });
    afterEach(() => {
      delete process.env.MATCH_CALIBRATION_FILE;
      calibrateModule.resetCalibrationCache();
    });

    it('without a calibration the scores are raw and say so', async () => {
      const res = await seeker.request('GET', `/jobs/${jobA._id}/match`);
      expect(res.body).toMatchObject({ scoreMethod: 'semantic', calibrated: false });
      expect(res.body.matchScore).toBe(res.body.rawScore);
    });

    it('the seeker feed and the single-job match return the calibrated score with the raw one kept', async () => {
      const before = (await seeker.request('GET', `/jobs/${jobA._id}/match`)).body.rawScore;
      process.env.MATCH_CALIBRATION_FILE = file;
      const single = await seeker.request('GET', `/jobs/${jobA._id}/match`);
      expect(single.body).toMatchObject({ scoreMethod: 'semantic', calibrated: true, rawScore: before });
      expect(single.body.matchScore).toBe(platt(before));
      expect(single.body.matchScore).not.toBe(before);

      const feed = await seeker.request('GET', '/jobs/matches');
      const item = feed.body.items.find((j) => j.id === String(jobA._id));
      expect(item).toMatchObject({ calibrated: true, rawScore: before, matchScore: platt(before) });
    });

    it('a keyword-only score is not calibrated', async () => {
      process.env.MATCH_CALIBRATION_FILE = file;
      const fresh = await seedJob(recruiter.seed, { title: 'Another React role', description: 'React work', requirements: { skills: ['react'] } });
      const feed = await seeker.request('GET', '/jobs/matches');
      const item = feed.body.items.find((j) => j.id === String(fresh._id));
      expect(item).toMatchObject({ scoreMethod: 'keyword', calibrated: false });
      expect(item.matchScore).toBe(item.rawScore);
    });

    it('the recruiter\'s candidate list and detail show the calibrated score, the raw one, and keep the ranking', async () => {
      const application = candidates.react.application;
      await insertRaw(harness.mongoose, 'MatchResult', {
        orgId: recruiter.seed.organization.id,
        jobId: jobA._id,
        applicationId: application._id,
        candidateUserId: candidates.react.user.id,
        score: 62,
        matchedSkills: ['react'],
        gapSkills: [],
        rank: 1,
      });
      process.env.MATCH_CALIBRATION_FILE = file;
      const list = await recruiter.session.request('GET', `/jobs/${jobA._id}/candidates`);
      const row = list.body.items.find((c) => c.id === String(candidates.react.user.id));
      expect(row).toMatchObject({ rawScore: 62, score: platt(62), rank: 1 });
      const detail = await recruiter.session.request('GET', `/candidates/${candidates.react.user.id}?jobId=${jobA._id}`);
      expect(detail.body).toMatchObject({ rawScore: 62, score: platt(62) });
    });
  });

  // ADR 0013: the Python AI service behind per-capability flags. The same suite runs three ways in CI: flags off (default),
  // flags on with the service up (AI_SERVICE_EXPECT=service) and flags on with the service down (AI_SERVICE_EXPECT=fallback).
  // Whatever the mode, the product's answers above are identical; this block checks WHICH path served them and what was sent.
  describe('AI service boundary (ADR 0013)', () => {
    const expected = process.env.AI_SERVICE_EXPECT || 'off';
    const flags = () => require('../../src/config/env').aiService.flags;
    const counter = async (name, labels) => {
      const metric = (await require('../../src/lib/metrics').registry.getMetricsAsJSON()).find((m) => m.name === name);
      return (metric?.values || []).filter((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val)).reduce((n, v) => n + v.value, 0);
    };
    let sent;
    let seekerSession;

    beforeAll(async () => {
      const u = await seedCandidate({ name: 'Boundary Seeker', summary: 'Frontend engineer', skills: ['react'], description: 'react interfaces' });
      seekerSession = await login(harness, u);
    });
    beforeEach(() => {
      sent = [];
      const real = globalThis.fetch;
      vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
        if (String(url).includes('/v1/')) sent.push({ url: String(url), body: String(init?.body || '') });
        return real(url, init);
      });
    });

    it('is configured the way this CI pass says it is', () => {
      if (expected === 'off') expect(flags()).toEqual({ match: false, retrieval: false, llm: false, parse: false, coach: false, agent: false });
      else expect(flags()).toEqual({ match: true, retrieval: true, llm: true, parse: true, coach: true, agent: true });
    });

    it('candidate search is served by the path the flags select, with identical answers', async () => {
      const ok = () => counter('ai_service_calls_total', { capability: 'retrieval.hybrid', outcome: 'success' });
      const fb = () => counter('ai_service_degraded_total', { capability: 'retrieval.hybrid', mode: 'fallback' });
      const [okBefore, fbBefore] = [await ok(), await fb()];
      const res = await search({ q: unique('react typescript') });
      expect(res.status).toBe(200);
      expect(names(res)).toEqual(expect.arrayContaining(['Ada React', 'Fran Fresh']));
      expect(names(res)).not.toContain('Olive Outsider');
      expect(res.body.mode).toBe('hybrid');
      const calls = sent.filter((c) => c.url.endsWith('/v1/retrieval/hybrid'));
      if (expected === 'off') {
        expect(calls).toHaveLength(0);
      } else {
        // With the service down the circuit breaker may already be open (earlier calls in this run failed), so no request need leave at all.
        if (expected === 'service') expect(calls).toHaveLength(1);
        expect(calls.length).toBeLessThanOrEqual(1);
      }
      for (const call of calls) {
        // Tenant filtering happens in Node BEFORE the call: nothing about the outsider (another organization's applicant) is sent.
        const body = JSON.parse(call.body);
        const sentOwners = new Set(body.chunks.map((c) => c.id.slice(0, c.id.lastIndexOf(':'))));
        expect(sentOwners).toEqual(new Set([String(candidates.react.version._id), String(candidates.python.version._id), String(candidates.fresh.version._id)]));
        expect(call.body).not.toContain(String(candidates.outsider.version._id));
        expect(call.body).not.toContain('decade of react');
      }
      expect(await ok()).toBe(okBefore + (expected === 'service' ? 1 : 0));
      expect(await fb()).toBe(fbBefore + (expected === 'fallback' ? 1 : 0));
    });

    it('the seeker feed is served by the path the flags select, with identical answers', async () => {
      const ok = () => counter('ai_service_calls_total', { capability: 'match.scoreJobs', outcome: 'success' });
      const fb = () => counter('ai_service_degraded_total', { capability: 'match.scoreJobs', mode: 'fallback' });
      const [okBefore, fbBefore] = [await ok(), await fb()];
      const res = await seekerSession.request('GET', '/jobs/matches');
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeGreaterThan(0);
      const calls = sent.filter((c) => c.url.endsWith('/v1/match/score-jobs'));
      if (expected === 'off') expect(calls).toHaveLength(0);
      if (expected === 'service') expect(calls).toHaveLength(1);
      expect(await ok()).toBe(okBefore + (expected === 'service' ? 1 : 0));
      expect(await fb()).toBe(fbBefore + (expected === 'fallback' ? 1 : 0));
    });
  });
});

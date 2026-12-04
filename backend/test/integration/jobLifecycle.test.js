import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// JOB-01. The AiJob lifecycle against a real database and a real queue: retry,
// duplicate delivery, the compare-and-set transitions, an unknown payload version, and
// a job added twice. Processors are run the way journey.test.js runs them: the job is
// taken from the real queue and its processor is called with it. To stand in for a
// BullMQ retry the same data is passed with a bigger `attemptsMade`, exactly as BullMQ
// does.
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('JOB-01: the AI job lifecycle is idempotent and guarded', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let db;
  let ObjectId;
  let seeker;
  let session;
  let resumeParse;
  let aiJobs;
  let parser;
  let resumeRepo;
  const toRemove = [];

  const count = (model, filter = {}) => db(model).countDocuments(filter);

  async function upload(name = 'cv.docx') {
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document><w:p><w:t>Sam Seeker. Frontend engineer. Skills: react, node.js. Built dashboards at Acme.</w:t></w:p></w:document>');
    const file = await zip.generateAsync({ type: 'nodebuffer' });
    const form = new FormData();
    form.append('resume', new Blob([file], { type: DOCX }), name);
    const res = await fetch(`${harness.baseUrl}/resumes/upload`, { method: 'POST', headers: { authorization: `Bearer ${session.token}` }, body: form });
    const body = await res.json();
    expect(res.status).toBe(202);
    const jobs = await queues[QUEUE_NAMES.RESUME_PARSE].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active']);
    const job = jobs.find((j) => j.data.aiJobId === body.jobId);
    expect(job).toBeTruthy();
    toRemove.push(job);
    return { ...body, job };
  }
  // What BullMQ hands the processor on attempt number `attemptsMade + 1`.
  const attempt = (job, attemptsMade) => ({ data: job.data, attemptsMade, opts: job.opts });
  const aiJob = (id) => db('AiJob').findOne({ _id: new ObjectId(id) });
  const pollStatus = async (id) => (await session.request('GET', `/ai-jobs/${id}`)).body.status;

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    ObjectId = m.Types.ObjectId;
    db = (name) => m.model(name).collection;
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    resumeParse = require('../../src/queue/processors/resumeParse.processor');
    aiJobs = require('../../src/modules/aiJobs/aiJob.repository');
    parser = require('../../src/ai/services/resumeParser.service');
    resumeRepo = require('../../src/modules/resumes/resume.repository');
    seeker = await createUserWithOrg(m, { role: 'seeker' });
    session = await login(harness, seeker);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    for (const job of toRemove) await job.remove().catch(() => {});
    await harness.stop();
  });

  describe('retry', () => {
    it('an attempt that fails part-way is never shown as failed, and the retry yields exactly one version', async () => {
      const { jobId, resumeId, job } = await upload();
      const parse = vi.spyOn(parser, 'parseResume');
      // The version is saved, then the next step fails: the partial-success case.
      vi.spyOn(resumeRepo, 'setCurrentVersion').mockRejectedValueOnce(new Error('injected: mongo hiccup'));

      await expect(resumeParse(attempt(job, 0))).rejects.toThrow('injected: mongo hiccup');

      // Between attempts the client sees "queued", never a failure, and the row says why.
      expect(await pollStatus(jobId)).toBe('queued');
      const between = await aiJob(jobId);
      expect(between.status).toBe('queued');
      expect(between.lastError).toBe('injected: mongo hiccup');
      expect(between.error).toBeNull();
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(1);

      // BullMQ retries: attempt 2 reuses the saved version instead of parsing again.
      await resumeParse(attempt(job, 1));

      expect(parse).toHaveBeenCalledTimes(1);
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(1);
      expect(await pollStatus(jobId)).toBe('done');
      expect((await aiJob(jobId)).attempts).toBe(2);
      expect((await session.request('GET', `/resumes/${resumeId}`)).body.status).toBe('parsed');
    });

    it('failing every attempt is recorded as failed only on the last one, and the resume is marked failed', async () => {
      const { jobId, resumeId, job } = await upload('doomed.docx');
      vi.spyOn(parser, 'parseResume').mockRejectedValue(new Error('injected: provider down'));

      await expect(resumeParse(attempt(job, 0))).rejects.toThrow('provider down');
      expect(await pollStatus(jobId)).toBe('queued');
      await expect(resumeParse(attempt(job, 1))).rejects.toThrow('provider down');
      expect(await pollStatus(jobId)).toBe('queued');
      await expect(resumeParse(attempt(job, 2))).rejects.toThrow('provider down'); // 3 of 3

      const final = await aiJob(jobId);
      expect(final.status).toBe('failed_needs_review');
      expect(final.error).toBe('injected: provider down');
      expect((await db('Resume').findOne({ _id: new ObjectId(resumeId) })).status).toBe('failed_needs_review');
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(0);
    });
  });

  describe('duplicate delivery', () => {
    it('delivering a finished job again has no side effect: no second version, parse or notification', async () => {
      const { jobId, resumeId, job } = await upload('dup.docx');
      await resumeParse(attempt(job, 0));
      expect(await pollStatus(jobId)).toBe('done');
      const doneRow = await aiJob(jobId);
      const parse = vi.spyOn(parser, 'parseResume');

      await resumeParse(attempt(job, 0)); // the same job delivered again (stalled-job re-delivery, double add)
      await resumeParse(attempt(job, 0));

      expect(parse).not.toHaveBeenCalled();
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(1);
      expect(await count('Notification', { dedupeKey: `resume-parsed:${jobId}` })).toBe(1);
      const after = await aiJob(jobId);
      expect(after.status).toBe('done');
      expect(after.attempts).toBe(doneRow.attempts); // not even claimed again
      expect(after.result).toEqual(doneRow.result);
    });

    it('a notification with the same dedupe key is created once, however many times it is requested', async () => {
      const notifications = require('../../src/modules/notifications/notification.service');
      const first = await notifications.notify(seeker.organization.id, seeker.user.id, { type: 't', message: 'm', dedupeKey: 'k1' });
      const second = await notifications.notify(seeker.organization.id, seeker.user.id, { type: 't', message: 'm', dedupeKey: 'k1' });

      expect(String(second._id)).toBe(String(first._id));
      expect(await count('Notification', { dedupeKey: 'k1' })).toBe(1);
    });

    it('a worker that finds the version already saved by a racing delivery uses it (unique index)', async () => {
      const { resumeId, jobId, job } = await upload('race.docx');
      // A racing delivery has already saved the version for this AiJob.
      await resumeRepo.createVersion(seeker.organization.id, resumeId, { rawText: 'x', structuredData: { summary: '', skills: ['go'], experience: [], education: [] }, sourceAiJobId: jobId });
      await expect(resumeRepo.createVersion(seeker.organization.id, resumeId, { rawText: 'y', structuredData: { skills: [] }, sourceAiJobId: jobId })).rejects.toMatchObject({ code: 11000 });

      await resumeParse(attempt(job, 0));

      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(1);
      expect(await pollStatus(jobId)).toBe('done');
    });
  });

  describe('compare-and-set transitions', () => {
    const org = () => seeker.organization.id;
    const fresh = (status, extra = {}) =>
      insertRaw(harness.mongoose, 'AiJob', { orgId: org(), type: 'ats-score', status, createdBy: seeker.user.id, payload: { v: 1 }, attempts: 0, ...extra });

    it('an illegal transition is refused (null) and the row is unchanged', async () => {
      const done = await fresh('done', { result: { score: 90 } });
      const queued = await fresh('queued');

      expect(await aiJobs.markFailed(org(), done._id, 'late failure')).toBeNull(); // done -> failed: no
      expect(await aiJobs.release(org(), done._id, 'x')).toBeNull(); // done -> queued: no
      expect(await aiJobs.claim(org(), done._id, { leaseMs: 60_000 })).toBeNull(); // done -> processing: no
      expect(await aiJobs.complete(org(), queued._id, { score: 1 })).toBeNull(); // queued -> done: no (must be claimed)

      expect((await aiJob(done._id)).status).toBe('done');
      expect((await aiJob(done._id)).result).toEqual({ score: 90 });
      expect((await aiJob(queued._id)).status).toBe('queued');
    });

    it('two claims race: exactly one wins', async () => {
      const row = await fresh('queued');
      const results = await Promise.all([aiJobs.claim(org(), row._id, { leaseMs: 60_000 }), aiJobs.claim(org(), row._id, { leaseMs: 60_000 })]);

      expect(results.filter(Boolean)).toHaveLength(1);
      expect((await aiJob(row._id)).attempts).toBe(1);
    });

    it('a live lease blocks a second claim; an expired lease (a crashed worker) can be taken over', async () => {
      const live = await fresh('processing');
      const crashed = await fresh('processing', { updatedAt: new Date(Date.now() - 3_600_000) });

      expect(await aiJobs.claim(org(), live._id, { leaseMs: 600_000 })).toBeNull();
      expect(await aiJobs.claim(org(), crashed._id, { leaseMs: 600_000 })).not.toBeNull();
      expect((await aiJob(crashed._id)).attempts).toBe(1);
    });

    it("a processor given a job that is being processed elsewhere throws and leaves the row alone", async () => {
      const row = await fresh('processing');
      const data = { aiJobId: String(row._id), orgId: String(org()), v: 1, resumeId: 'r', versionId: 'v' };
      const atsScore = require('../../src/queue/processors/atsScore.processor');

      await expect(atsScore({ data, attemptsMade: 2, opts: { attempts: 3 } })).rejects.toThrow(/another delivery/);

      expect((await aiJob(row._id)).status).toBe('processing');
    });
  });

  describe('payload version', () => {
    it('a job with an unknown version fails cleanly: failed_needs_review, a clear error, and no work done', async () => {
      const { jobId, resumeId, job } = await upload('future.docx');
      const parse = vi.spyOn(parser, 'parseResume');

      await expect(resumeParse({ data: { ...job.data, v: 99 }, attemptsMade: 0, opts: job.opts })).resolves.toBeUndefined(); // acknowledged, not retried

      const row = await aiJob(jobId);
      expect(row.status).toBe('failed_needs_review');
      expect(row.error).toMatch(/Unsupported job payload version 99/);
      expect(parse).not.toHaveBeenCalled();
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(0);
    });

    it('everything the API enqueues carries the current version', async () => {
      const { job } = await upload('versioned.docx');
      expect(job.data.v).toBe(1);
      const stored = await aiJob(job.data.aiJobId);
      expect(stored.payload.v).toBe(1);
    });
  });

  describe('deterministic job ids', () => {
    it('adding the same AiJob twice puts one job on the queue', async () => {
      const { job } = await upload('twice.docx');
      const { addBounded, bullJobId } = require('../../src/queue/queues');
      expect(job.id).toBe(bullJobId(job.data.aiJobId));

      await addBounded(QUEUE_NAMES.RESUME_PARSE, 'parse', job.data, { jobId: job.id });
      await addBounded(QUEUE_NAMES.RESUME_PARSE, 'parse', job.data, { jobId: job.id });

      const all = await queues[QUEUE_NAMES.RESUME_PARSE].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active', 'completed', 'failed']);
      expect(all.filter((j) => j.id === job.id)).toHaveLength(1);
    });
  });
});

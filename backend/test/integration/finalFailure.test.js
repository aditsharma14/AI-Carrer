import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg } = require('./support/factories');

// Review of the round 1 lease fix (987ba35). Three gaps in what happens when a job ENDS for good, on a real MongoDB, Redis and BullMQ:
//   1. the sweeper stops a job that was lost too often (failExhausted) but never ran the job type's onFinalFailure, so a stopped resume
//      parse left the Resume 'processing' and its uploaded file behind;
//   2. runAiJob ran onFinalFailure even when markFailed matched nothing (its claim was lost), so a stale worker could fail the Resume and
//      delete the file while a newer claim was still working;
//   3. requeueFailed reset `attempts` but not `reclaims`, so a replayed job was stopped again after one more lost worker.
describe('the end of a job: cleanup runs once, and only for the claim that recorded the failure', { timeout: 120000 }, () => {
  let harness;
  let env;
  let jobs;
  let queues;
  let sweepOnce;
  let processResumeParse;
  let resumeRepository;
  let uploadedFileRepository;
  let resumeParserService;
  let owner;
  const saved = {};
  const coll = (name) => harness.mongoose.connection.collection(name);
  const old = () => new Date(Date.now() - 120_000);

  /** A resume that is being parsed, its uploaded file, and the resume-parse AiJob row that carries both (as resume.service.js writes them). */
  async function parsing(overrides = {}) {
    const org = owner.organization.id;
    const resume = await resumeRepository.createResume(org, owner.user.id, { title: 'cv.pdf', source: 'upload', status: 'processing' });
    const file = await uploadedFileRepository.create(org, { ownerUserId: owner.user.id, mimetype: 'application/pdf', size: 4, data: Buffer.from('%PDF') });
    const row = await jobs.create({
      orgId: org,
      type: 'resume-parse',
      createdBy: owner.user.id,
      payload: { resumeId: String(resume._id), userId: String(owner.user.id), fileId: String(file._id), mimetype: 'application/pdf' },
    });
    if (Object.keys(overrides).length) await coll('aijobs').updateOne({ _id: row._id }, { $set: overrides });
    return { resume, file, row };
  }
  const resumeStatus = async (resume) => (await coll('resumes').findOne({ _id: resume._id })).status;
  const fileExists = async (file) => (await coll('uploadedfiles').findOne({ _id: file._id })) !== null;

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues } = require('../../src/queue/queues'));
    ({ sweepOnce } = require('../../src/queue/sweeper'));
    processResumeParse = require('../../src/queue/processors/resumeParse.processor');
    resumeRepository = require('../../src/modules/resumes/resume.repository');
    uploadedFileRepository = require('../../src/modules/resumes/uploadedFile.repository');
    resumeParserService = require('../../src/ai/services/resumeParser.service');
    jobs = require('../../src/modules/aiJobs/aiJob.repository');
    env = require('../../src/config/env');
    Object.assign(saved, env.queue);
  });
  beforeEach(async () => {
    await harness.reset();
    await queues['resume-parse'].obliterate({ force: true });
    owner = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(env.queue, saved);
  });
  afterAll(async () => {
    await queues['resume-parse'].obliterate({ force: true }).catch(() => {});
    await harness.stop();
  });

  describe('1. the sweeper stops a job that was lost too often', () => {
    it('runs the job type\'s cleanup: the resume shows as failed and the uploaded file is deleted', async () => {
      const { resume, file, row } = await parsing({ status: 'processing', claimToken: 't', reclaims: 3, updatedAt: old() });
      const summary = await sweepOnce({ leaseMs: 30_000, maxReclaims: 3, olderThanMs: 3_600_000 });
      expect(summary.stopped).toBe(1);
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'failed_needs_review' });
      expect(await resumeStatus(resume)).toBe('failed_needs_review');
      expect(await fileExists(file)).toBe(false);
    });

    it('runs it exactly once, however many sweeps and sweepers see the row', async () => {
      const { resume, row } = await parsing({ status: 'processing', claimToken: 't', reclaims: 3, updatedAt: old() });
      const markFailed = vi.spyOn(resumeRepository, 'markFailed');
      const deleteFile = vi.spyOn(uploadedFileRepository, 'deleteById');
      const opts = { leaseMs: 30_000, maxReclaims: 3, olderThanMs: 3_600_000 };
      const runs = await Promise.all([sweepOnce(opts), sweepOnce(opts), sweepOnce(opts), sweepOnce(opts)]);
      await sweepOnce(opts);
      expect(runs.reduce((n, s) => n + s.stopped, 0)).toBe(1);
      expect(markFailed).toHaveBeenCalledTimes(1);
      expect(deleteFile).toHaveBeenCalledTimes(1);
      expect(markFailed).toHaveBeenCalledWith(String(owner.organization.id), String(resume._id));
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'failed_needs_review' });
    });

    it('a cleanup that throws does not stop the sweep or un-stop the job, and the next sweep does not run it again', async () => {
      const { row } = await parsing({ status: 'processing', claimToken: 't', reclaims: 3, updatedAt: old() });
      const markFailed = vi.spyOn(resumeRepository, 'markFailed').mockRejectedValue(new Error('mongo blip'));
      const opts = { leaseMs: 30_000, maxReclaims: 3, olderThanMs: 3_600_000 };
      await expect(sweepOnce(opts)).resolves.toMatchObject({ stopped: 1 });
      await sweepOnce(opts);
      expect(markFailed).toHaveBeenCalledTimes(1);
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'failed_needs_review' });
    });

    it('a job type with no cleanup is stopped all the same', async () => {
      const org = owner.organization.id;
      const row = await jobs.create({ orgId: org, type: 'ats-score', createdBy: owner.user.id, payload: { v: 1 } });
      await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'processing', claimToken: 't', reclaims: 3, updatedAt: old() } });
      await expect(sweepOnce({ leaseMs: 30_000, maxReclaims: 3, olderThanMs: 3_600_000 })).resolves.toMatchObject({ stopped: 1 });
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'failed_needs_review' });
    });
  });

  describe('2. a stale worker\'s final failure', () => {
    const parseJob = ({ row, resume, file }) => ({
      data: { aiJobId: String(row._id), orgId: String(owner.organization.id), resumeId: String(resume._id), userId: String(owner.user.id), fileId: String(file._id), mimetype: 'application/pdf' },
      opts: { attempts: 1 },
      attemptsMade: 0,
    });

    it('does not fail the resume or delete the file when its claim was lost: a newer claim is working', async () => {
      const made = await parsing();
      vi.spyOn(resumeParserService, 'parseResume').mockImplementation(async () => {
        // while this (slow) handler runs, the lease is taken over by a newer claim
        await coll('aijobs').updateOne({ _id: made.row._id }, { $set: { claimToken: 'newer-claim' } });
        throw new Error('the model fell over');
      });
      await expect(processResumeParse(parseJob(made))).rejects.toThrow('the model fell over');
      expect(await coll('aijobs').findOne({ _id: made.row._id })).toMatchObject({ status: 'processing', claimToken: 'newer-claim' }); // the newer claim is untouched
      expect(await resumeStatus(made.resume)).toBe('processing');
      expect(await fileExists(made.file)).toBe(true);
    });

    it('still cleans up when it IS the claim that records the failure, once', async () => {
      const made = await parsing();
      vi.spyOn(resumeParserService, 'parseResume').mockRejectedValue(new Error('the model fell over'));
      const markFailed = vi.spyOn(resumeRepository, 'markFailed');
      await expect(processResumeParse(parseJob(made))).rejects.toThrow('the model fell over');
      expect(await coll('aijobs').findOne({ _id: made.row._id })).toMatchObject({ status: 'failed_needs_review' });
      expect(await resumeStatus(made.resume)).toBe('failed_needs_review');
      expect(await fileExists(made.file)).toBe(false);
      expect(markFailed).toHaveBeenCalledTimes(1);
    });
  });

  describe('3. replaying a failed job', () => {
    it('resets the reclaim count with the attempt count, so the replay gets a full budget of both', async () => {
      const org = owner.organization.id;
      const row = await jobs.create({ orgId: org, type: 'ats-score', createdBy: owner.user.id, payload: { v: 1 } });
      await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'failed_needs_review', attempts: 3, reclaims: 3, error: 'stopped', claimToken: null } });
      const replayed = await jobs.requeueFailed(org, row._id);
      expect(replayed).toMatchObject({ status: 'queued', attempts: 0, reclaims: 0, error: null });
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'queued', attempts: 0, reclaims: 0 });
      // and it can be lost twice more without being stopped (limit 3)
      await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'processing', claimToken: 't', updatedAt: old() } });
      expect(await jobs.reclaimExpired(org, row._id, new Date(Date.now() - 30_000), { maxReclaims: 3 })).toMatchObject({ reclaims: 1 });
    });
  });
});

// Audit round 2, limitation 10 (m3): the uploaded file is deleted by onDone, which runs only for the claim that recorded the result, and
// not by the handler. A stale handler that finishes after its claim was taken over used to delete the file the newer claim still needed.
describe('the uploaded file is deleted by the claim that completed the parse', { timeout: 120000 }, () => {
  let harness;
  let env;
  let jobs;
  let queues;
  let processResumeParse;
  let resumeRepository;
  let uploadedFileRepository;
  let resumeParserService;
  let owner;
  const saved = {};
  const coll = (name) => harness.mongoose.connection.collection(name);
  const PARSED = { rawText: 'Jane Doe\nEngineer', structuredData: { summary: 'Engineer', skills: ['go'], experience: [], education: [] }, security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] } };

  async function parsing() {
    const org = owner.organization.id;
    const resume = await resumeRepository.createResume(org, owner.user.id, { title: 'cv.pdf', source: 'upload', status: 'processing' });
    const file = await uploadedFileRepository.create(org, { ownerUserId: owner.user.id, mimetype: 'application/pdf', size: 4, data: Buffer.from('%PDF') });
    const row = await jobs.create({ orgId: org, type: 'resume-parse', createdBy: owner.user.id, payload: { resumeId: String(resume._id), userId: String(owner.user.id), fileId: String(file._id), mimetype: 'application/pdf' } });
    const job = { data: { aiJobId: String(row._id), orgId: String(org), resumeId: String(resume._id), userId: String(owner.user.id), fileId: String(file._id), mimetype: 'application/pdf' }, opts: { attempts: 3 }, attemptsMade: 0 };
    return { resume, file, row, job };
  }
  const fileExists = async (file) => (await coll('uploadedfiles').findOne({ _id: file._id })) !== null;

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues } = require('../../src/queue/queues'));
    processResumeParse = require('../../src/queue/processors/resumeParse.processor');
    resumeRepository = require('../../src/modules/resumes/resume.repository');
    uploadedFileRepository = require('../../src/modules/resumes/uploadedFile.repository');
    resumeParserService = require('../../src/ai/services/resumeParser.service');
    jobs = require('../../src/modules/aiJobs/aiJob.repository');
    env = require('../../src/config/env');
    Object.assign(saved, env.queue);
  });
  beforeEach(async () => {
    await harness.reset();
    owner = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(env.queue, saved);
  });
  afterAll(async () => {
    await queues['resume-parse'].obliterate({ force: true }).catch(() => {});
    await harness.stop();
  });

  it('a stale handler that finishes after its claim was taken over leaves the file for the newer claim, which then parses and deletes it', async () => {
    const { resume, file, row, job } = await parsing();
    const parse = vi.spyOn(resumeParserService, 'parseResume').mockImplementationOnce(async () => {
      await coll('aijobs').updateOne({ _id: row._id }, { $set: { claimToken: 'newer-claim' } }); // the lease was taken over while this handler ran
      return PARSED;
    });
    await processResumeParse(job);
    expect(await fileExists(file)).toBe(true); // before the fix the stale handler had already deleted it
    expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'processing', claimToken: 'newer-claim' });

    // the newer claim: it finds the version the stale handler saved (keyed by the job id), so nothing is parsed twice, and it completes
    await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'queued', claimToken: null } });
    await processResumeParse(job);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'done' });
    expect(await fileExists(file)).toBe(false);
    expect((await coll('resumes').findOne({ _id: resume._id })).status).toBe('parsed');
  });

  it('a parse that completes normally still deletes its file', async () => {
    const { file, row, job } = await parsing();
    vi.spyOn(resumeParserService, 'parseResume').mockResolvedValueOnce(PARSED);
    await processResumeParse(job);
    expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'done' });
    expect(await fileExists(file)).toBe(false);
  });
});

// Audit round 2, m1: nothing bounded how long a handler may run, and the heartbeat keeps the lease of a handler that never returns alive
// for ever. A job that runs longer than AI_JOB_MAX_RUN_MS is stopped with a clear message, and its type's cleanup runs.
describe('a job that runs longer than the maximum run time is stopped', { timeout: 120000 }, () => {
  let harness;
  let env;
  let jobs;
  let queues;
  let runAiJob;
  let processResumeParse;
  let resumeRepository;
  let uploadedFileRepository;
  let resumeParserService;
  let owner;
  const saved = {};
  const coll = (name) => harness.mongoose.connection.collection(name);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues } = require('../../src/queue/queues'));
    ({ runAiJob } = require('../../src/queue/runAiJob'));
    processResumeParse = require('../../src/queue/processors/resumeParse.processor');
    resumeRepository = require('../../src/modules/resumes/resume.repository');
    uploadedFileRepository = require('../../src/modules/resumes/uploadedFile.repository');
    resumeParserService = require('../../src/ai/services/resumeParser.service');
    jobs = require('../../src/modules/aiJobs/aiJob.repository');
    env = require('../../src/config/env');
    Object.assign(saved, env.queue);
  });
  beforeEach(async () => {
    await harness.reset();
    owner = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(env.queue, saved);
  });
  afterAll(async () => {
    await queues['resume-parse'].obliterate({ force: true }).catch(() => {});
    await harness.stop();
  });

  it('a handler that never returns ends failed_needs_review with a message that names the limit, and is not retried', async () => {
    env.queue.leaseMs = 900;
    env.queue.heartbeatMs = 200;
    env.queue.maxRunMs = 1500;
    const row = await jobs.create({ orgId: owner.organization.id, type: 'ats-score', createdBy: owner.user.id, payload: { v: 1 } });
    const process = runAiJob('ats-score', () => new Promise(() => {}));
    const started = Date.now();
    await expect(process({ data: { aiJobId: String(row._id), orgId: String(owner.organization.id), v: 1 }, opts: { attempts: 3 }, attemptsMade: 0 })).rejects.toThrow(/longer than/);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1400);
    expect(Date.now() - started).toBeLessThan(10_000);
    const stopped = await coll('aijobs').findOne({ _id: row._id });
    expect(stopped).toMatchObject({ status: 'failed_needs_review', claimToken: null });
    expect(stopped.error).toMatch(/ran longer than 1500 ms \(AI_JOB_MAX_RUN_MS\)/);
    // the heartbeat of the stopped handler is gone: the row is not touched again
    const at = (await coll('aijobs').findOne({ _id: row._id })).updatedAt.getTime();
    await sleep(700);
    expect((await coll('aijobs').findOne({ _id: row._id })).updatedAt.getTime()).toBe(at);
  });

  it('runs the job type\'s cleanup: a resume parse that hangs leaves the resume failed and its file deleted', async () => {
    env.queue.maxRunMs = 1200;
    const org = owner.organization.id;
    const resume = await resumeRepository.createResume(org, owner.user.id, { title: 'cv.pdf', source: 'upload', status: 'processing' });
    const file = await uploadedFileRepository.create(org, { ownerUserId: owner.user.id, mimetype: 'application/pdf', size: 4, data: Buffer.from('%PDF') });
    const row = await jobs.create({ orgId: org, type: 'resume-parse', createdBy: owner.user.id, payload: { resumeId: String(resume._id), userId: String(owner.user.id), fileId: String(file._id), mimetype: 'application/pdf' } });
    vi.spyOn(resumeParserService, 'parseResume').mockImplementation(() => new Promise(() => {}));
    await expect(processResumeParse({ data: { aiJobId: String(row._id), orgId: String(org), resumeId: String(resume._id), userId: String(owner.user.id), fileId: String(file._id), mimetype: 'application/pdf' }, opts: { attempts: 3 }, attemptsMade: 0 })).rejects.toThrow(/longer than/);
    expect((await coll('resumes').findOne({ _id: resume._id })).status).toBe('failed_needs_review');
    expect(await coll('uploadedfiles').findOne({ _id: file._id })).toBeNull();
  });

  it('a job that finishes within the limit is unaffected, and its timer does not outlive it', async () => {
    env.queue.maxRunMs = 60_000;
    const row = await jobs.create({ orgId: owner.organization.id, type: 'ats-score', createdBy: owner.user.id, payload: { v: 1 } });
    const process = runAiJob('ats-score', async () => ({ ok: true }));
    await process({ data: { aiJobId: String(row._id), orgId: String(owner.organization.id), v: 1 }, opts: { attempts: 3 }, attemptsMade: 0 });
    expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'done', result: { ok: true } });
  });
});

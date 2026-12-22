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

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// DATA-01. An uploaded resume is stored once, in UploadedFile; only its id goes through
// the queue and the AiJob; the worker deletes it once parsed (roadmap decision D3).
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
// Anything longer than this in a payload or result is not a reference, it is content
// (a base64 copy of even a tiny DOCX is over 800 characters).
const SMALL = 200;

// Every string in a value, however deep.
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Buffer.isBuffer(value)) out.push('<buffer>'.repeat(1 + Math.ceil(value.length / 8)));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, out));
  return out;
}

describe('DATA-01: uploaded files are stored once, referenced by id, and deleted after parsing', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let db;
  let ObjectId;
  let seeker;
  let other; // a user in a different tenant
  let session;
  let resumeParse;
  let parser;
  let fileRepo;
  let docxBytes;
  const toRemove = [];

  const count = (model, filter = {}) => db(model).countDocuments(filter);
  const aiJob = (id) => db('AiJob').findOne({ _id: new ObjectId(id) });
  const attempt = (job, attemptsMade) => ({ data: job.data, attemptsMade, opts: job.opts });

  async function upload(name = 'cv.docx') {
    const form = new FormData();
    form.append('resume', new Blob([docxBytes], { type: DOCX }), name);
    const res = await fetch(`${harness.baseUrl}/resumes/upload`, { method: 'POST', headers: { authorization: `Bearer ${session.token}` }, body: form });
    const body = await res.json();
    if (res.status === 202) {
      const jobs = await queues[QUEUE_NAMES.RESUME_PARSE].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active']);
      const job = jobs.find((j) => j.data.aiJobId === body.jobId);
      toRemove.push(job);
      return { status: res.status, ...body, job };
    }
    return { status: res.status, body };
  }

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    ObjectId = m.Types.ObjectId;
    db = (name) => m.model(name).collection;
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    resumeParse = require('../../src/queue/processors/resumeParse.processor');
    parser = require('../../src/ai/services/resumeParser.service');
    fileRepo = require('../../src/modules/resumes/uploadedFile.repository');

    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document><w:p><w:t>Sam Seeker. Frontend engineer. Skills: react, node.js. Built dashboards at Acme.</w:t></w:p></w:document>');
    docxBytes = await zip.generateAsync({ type: 'nodebuffer' });

    seeker = await createUserWithOrg(m, { role: 'seeker' });
    other = await createUserWithOrg(m, { role: 'seeker' });
    session = await login(harness, seeker);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    for (const job of toRemove) await job?.remove().catch(() => {});
    await harness.stop();
  });

  it('an upload stores the file once and puts only a reference in the queue job and the AiJob', async () => {
    const { status, jobId, resumeId, job } = await upload();
    expect(status).toBe(202);

    // The file itself is in UploadedFile, owned by the uploader's tenant.
    const stored = await db('UploadedFile').find({ orgId: seeker.organization.id }).toArray();
    expect(stored).toHaveLength(1);
    expect(stored[0].data.length()).toBe(docxBytes.length);
    expect(stored[0]).toMatchObject({ mimetype: DOCX, size: docxBytes.length });
    expect(String(stored[0].ownerUserId)).toBe(String(seeker.user.id));

    // The queue job (read back from real Redis) is a small reference.
    expect(job.data).toMatchObject({ aiJobId: jobId, resumeId, fileId: String(stored[0]._id), mimetype: DOCX, v: 1 });
    expect(job.data).not.toHaveProperty('fileBuffer');
    expect(strings(job.data).filter((s) => s.length > SMALL)).toEqual([]);
    expect(JSON.stringify(job.data).length).toBeLessThan(500);

    // So is the AiJob document.
    const row = await aiJob(jobId);
    expect(row.payload).not.toHaveProperty('fileBuffer');
    expect(row.payload.fileId).toBe(String(stored[0]._id));
    expect(strings(row.payload).filter((s) => s.length > SMALL)).toEqual([]);
  });

  it('the file is deleted once the worker has parsed it, and the AiJob result holds no file bytes or raw text', async () => {
    const { jobId, resumeId, job } = await upload('parse-me.docx');
    const before = await count('UploadedFile');
    expect(before).toBeGreaterThan(0);

    await resumeParse(attempt(job, 0));

    expect(await count('UploadedFile', { _id: new ObjectId(job.data.fileId) })).toBe(0);
    expect((await session.request('GET', `/resumes/${resumeId}`)).body.status).toBe('parsed');
    const row = await aiJob(jobId);
    expect(row.status).toBe('done');
    expect(row.result).not.toHaveProperty('rawText');
    expect(row.result).not.toHaveProperty('fileBuffer');
    expect(strings(row.result).filter((s) => s.length > SMALL)).toEqual([]);
    // The text itself lives only on the version.
    const version = await db('ResumeVersion').findOne({ resumeId: new ObjectId(resumeId) });
    expect(version.rawText).toContain('Sam Seeker');
  });

  it('a failed attempt that will be retried keeps the file; the final failure deletes it', async () => {
    const { jobId, resumeId, job } = await upload('doomed.docx');
    vi.spyOn(parser, 'parseResume').mockRejectedValue(new Error('injected: provider down'));
    const fileFilter = { _id: new ObjectId(job.data.fileId) };

    await expect(resumeParse(attempt(job, 0))).rejects.toThrow('provider down');
    expect(await count('UploadedFile', fileFilter)).toBe(1); // the retry needs it
    await expect(resumeParse(attempt(job, 1))).rejects.toThrow('provider down');
    expect(await count('UploadedFile', fileFilter)).toBe(1);
    await expect(resumeParse(attempt(job, 2))).rejects.toThrow('provider down');

    expect(await count('UploadedFile', fileFilter)).toBe(0);
    expect((await aiJob(jobId)).status).toBe('failed_needs_review');
    expect((await db('Resume').findOne({ _id: new ObjectId(resumeId) })).status).toBe('failed_needs_review');
  });

  it('a file that has expired fails the job at once with a clear message (retrying cannot bring it back)', async () => {
    const { jobId, job } = await upload('expired.docx');
    await db('UploadedFile').deleteOne({ _id: new ObjectId(job.data.fileId) }); // what the TTL monitor would do
    const parse = vi.spyOn(parser, 'parseResume');

    await expect(resumeParse(attempt(job, 0))).rejects.toThrow(/no longer available/);

    const row = await aiJob(jobId);
    expect(row.status).toBe('failed_needs_review');
    expect(row.error).toMatch(/Upload the resume again/);
    expect(parse).not.toHaveBeenCalled();
  });

  it('a job queued before this change, still carrying the file as base64, is parsed (back-compat)', async () => {
    const m = harness.mongoose;
    const resume = await insertRaw(m, 'Resume', { orgId: seeker.organization.id, userId: seeker.user.id, title: 'legacy.docx', source: 'upload', status: 'processing' });
    const legacyAiJob = await insertRaw(m, 'AiJob', { orgId: seeker.organization.id, type: 'resume-parse', status: 'queued', createdBy: seeker.user.id, payload: {}, attempts: 0 });
    const data = { aiJobId: String(legacyAiJob._id), orgId: String(seeker.organization.id), resumeId: String(resume._id), userId: String(seeker.user.id), fileBuffer: docxBytes.toString('base64'), mimetype: DOCX };

    await resumeParse({ data, attemptsMade: 0, opts: { attempts: 3 } });

    expect((await aiJob(legacyAiJob._id)).status).toBe('done');
    expect(await count('ResumeVersion', { resumeId: resume._id })).toBe(1);
    expect((await db('Resume').findOne({ _id: resume._id })).status).toBe('parsed');
  });

  it('if the queue refuses the job, the stored file is removed and the resume is marked failed', async () => {
    const filesBefore = await count('UploadedFile');
    const resumesBefore = await count('Resume', { status: 'failed_needs_review' });
    vi.spyOn(queues[QUEUE_NAMES.RESUME_PARSE], 'add').mockRejectedValue(new Error('injected: redis hiccup'));

    const res = await upload('refused.docx');

    expect(res.status).toBe(503);
    expect(await count('UploadedFile')).toBe(filesBefore);
    expect(await count('Resume', { status: 'failed_needs_review' })).toBe(resumesBefore + 1);
  });

  describe('retention and isolation', () => {
    it('UploadedFile has a TTL index on expiresAt with expireAfterSeconds 0, and expiry is 24 hours out', async () => {
      const indexes = await db('UploadedFile').indexes();
      const ttl = indexes.find((i) => i.key.expiresAt === 1);
      expect(ttl).toBeTruthy();
      expect(ttl.expireAfterSeconds).toBe(0);

      const { job } = await upload('ttl.docx');
      const file = await db('UploadedFile').findOne({ _id: new ObjectId(job.data.fileId) });
      const hours = (file.expiresAt - file.createdAt) / 3_600_000;
      expect(hours).toBeGreaterThan(23.9);
      expect(hours).toBeLessThan(24.1);
    });

    it('AiJob rows expire after 30 days (TTL index, expireAfterSeconds 0)', async () => {
      const ttl = (await db('AiJob').indexes()).find((i) => i.key.expiresAt === 1);
      expect(ttl?.expireAfterSeconds).toBe(0);
      const { jobId } = await upload('ttl2.docx');
      const row = await aiJob(jobId);
      const days = (row.expiresAt - row.createdAt) / 86_400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThan(30.1);
    });

    it("tenant B cannot read tenant A's file: a scoped read finds nothing, an unscoped read is refused", async () => {
      const { job } = await upload('tenant.docx');
      const fileId = job.data.fileId;

      expect(await fileRepo.findByIdScoped(seeker.organization.id, fileId)).not.toBeNull();
      expect(await fileRepo.findByIdScoped(other.organization.id, fileId)).toBeNull();
      await expect(harness.mongoose.model('UploadedFile').findOne({ _id: fileId })).rejects.toThrow(/without an orgId filter/);
      // and tenant B cannot delete it either
      await fileRepo.deleteById(other.organization.id, fileId);
      expect(await count('UploadedFile', { _id: new ObjectId(fileId) })).toBe(1);
    });
  });
});

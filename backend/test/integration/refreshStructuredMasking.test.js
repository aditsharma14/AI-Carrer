import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');

// Audit round 2, M1 on the real database. Vectors and chunk texts stored BEFORE the fix were made from the structured text with its
// contact details and the person's name in it. `scripts/backfill-embeddings.js --refresh` (backfillEmbeddings({ refresh: true })) must
// replace them, and remove the old text, in every tenant, once; a second run must do nothing; and a worker given another tenant's
// org id must find nothing to embed.
const SECRETS = ['priya.natarajan@example.org', '7700 900123', '555-0187', '9876543210', '17 Elm Grove Road', 'linkedin.com/in/priya-natarajan-synth', 'github.com/priyanat', 'Priya Natarajan'];
const SECURITY = { suspicious: false, rules: [], redactions: 0, droppedSkills: [] };
const STRUCTURED = {
  summary: 'Priya Natarajan. Write to priya.natarajan@example.org or call +44 7700 900123. I live at 17 Elm Grove Road, Leeds. Profile: https://www.linkedin.com/in/priya-natarajan-synth',
  skills: ['Python', 'SQL', 'mail priya.natarajan@example.org'],
  experience: [{ title: 'Senior Data Engineer', company: 'Northwind Analytics', startDate: '2020-02', endDate: '2024-06', description: 'Built ETL. Reference: Priya Natarajan, (212) 555-0187, github.com/priyanat, mobile 9876543210' }],
  education: [{ school: 'University of Leeds', degree: 'BSc (contact priya.natarajan@example.org)', year: '2016' }],
};

describe('backfill --refresh replaces vectors made from unmasked structured text (audit round 2, M1)', () => {
  let harness;
  let db;
  let aiClient;
  let store;
  let embedOwner;
  let hashOf;
  let chunkResumeVersion;
  let backfill;
  let embedResumeVersion;
  let aiJobRepository;
  let runWith;

  const rowsOf = (versionId) => db('Embedding').find({ ownerId: versionId }).sort({ chunkIndex: 1 }).toArray();
  const textOf = (rows) => rows.map((r) => r.text).join('\n');
  const leaks = (rows) => SECRETS.filter((s) => textOf(rows).includes(s));

  async function seed(user) {
    const m = harness.mongoose;
    const version = await insertRaw(m, 'ResumeVersion', { orgId: user.organization.id, resumeId: null, rawText: null, structuredData: STRUCTURED, security: SECURITY });
    const resume = await insertRaw(m, 'Resume', { orgId: user.organization.id, userId: user.user.id, title: 'CV', source: 'manual', status: 'parsed', currentVersionId: version._id });
    await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    return { ...version, resumeId: resume._id };
  }
  // The stored vectors as the code before this fix made them: chunked from the version with masking switched off.
  async function embedAsBefore(user, version) {
    process.env.MASK_PROTECTED_ATTRIBUTES = 'false';
    let chunks;
    try {
      chunks = chunkResumeVersion(version);
    } finally {
      delete process.env.MASK_PROTECTED_ATTRIBUTES;
    }
    await embedOwner({ orgId: user.organization.id, ownerType: 'resumeVersion', ownerId: version._id, chunks }, { store });
  }

  beforeAll(async () => {
    harness = await startHarness();
    db = (name) => harness.mongoose.model(name).collection;
    aiClient = require('../../src/ai/client/aiClient');
    store = require('../../src/modules/retrieval/vectorStore.instance');
    ({ embedOwner, hashOf } = require('../../src/modules/retrieval/embedOwner'));
    ({ chunkResumeVersion } = require('../../src/ai/rag/chunking'));
    backfill = require('../../src/modules/retrieval/backfill');
    embedResumeVersion = require('../../src/queue/processors/embedResumeVersion.processor');
    aiJobRepository = require('../../src/modules/aiJobs/aiJob.repository');
    runWith = async (orgId, resumeVersionId) => {
      const payload = { orgId: String(orgId), resumeVersionId: String(resumeVersionId), v: 1 };
      const aiJob = await aiJobRepository.create({ orgId, type: 'embed-resume-version', createdBy: undefined, payload });
      await embedResumeVersion({ data: { aiJobId: String(aiJob._id), ...payload }, attemptsMade: 0, opts: { attempts: 3 } });
      return db('AiJob').findOne({ _id: aiJob._id });
    };
  });
  beforeEach(async () => {
    await harness.reset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MASK_PROTECTED_ATTRIBUTES;
  });
  afterAll(async () => {
    await harness.stop();
  });

  it('the legacy rows really carry the details (the test is not vacuous)', async () => {
    const user = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Priya Natarajan' });
    const version = await seed(user);
    await embedAsBefore(user, version);
    expect(leaks(await rowsOf(version._id)).length).toBeGreaterThanOrEqual(6);
  });

  it('inline refresh replaces them in every tenant: no old text is left, each chunk is the masked one, a second run does nothing', async () => {
    const a = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Priya Natarajan' });
    const b = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Priya Natarajan' });
    const va = await seed(a);
    const vb = await seed(b);
    await embedAsBefore(a, va);
    await embedAsBefore(b, vb);
    const before = (await rowsOf(va._id)).map((r) => r.contentHash);

    const first = await backfill.backfillEmbeddings({ mode: 'inline', refresh: true });
    expect(first).toMatchObject({ refresh: true, refreshed: 2, failed: 0 });

    for (const [user, version] of [[a, va], [b, vb]]) {
      const rows = await rowsOf(version._id);
      expect(leaks(rows)).toEqual([]);
      const expected = chunkResumeVersion(version, { names: ['Priya Natarajan'] });
      expect(rows.map((r) => r.contentHash)).toEqual(expected.map(hashOf)); // every stale row pruned, none left over
      expect(textOf(rows)).toContain('Northwind Analytics'); // the signal stays
      expect(textOf(rows)).toContain('Python');
      expect(user).toBeTruthy();
    }
    expect((await rowsOf(va._id)).map((r) => r.contentHash)).not.toEqual(before);

    const spy = vi.spyOn(aiClient, 'embedMany');
    const second = await backfill.backfillEmbeddings({ mode: 'inline', refresh: true });
    expect(second.refreshed).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('without --refresh the old vectors stay (the documented limit), so the runbook says to refresh', async () => {
    const user = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Priya Natarajan' });
    const version = await seed(user);
    await embedAsBefore(user, version);
    const summary = await backfill.backfillEmbeddings({ mode: 'inline' });
    expect(summary.refreshed).toBe(0);
    expect(leaks(await rowsOf(version._id)).length).toBeGreaterThan(0);
  });

  it('the embed job writes masked chunks, with the owner\'s name known from the account', async () => {
    const user = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Priya Natarajan' });
    const version = await seed(user);
    await runWith(user.organization.id, version._id);
    expect(leaks(await rowsOf(version._id))).toEqual([]);
  });

  it('cross-tenant: a worker given another organization\'s id finds no version and writes nothing', async () => {
    const owner = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Priya Natarajan' });
    const other = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Someone Else' });
    const version = await seed(owner);
    const job = await runWith(other.organization.id, version._id);
    expect(job.result).toEqual({ skipped: 'the resume version no longer exists' });
    expect(await rowsOf(version._id)).toEqual([]);
  });
});

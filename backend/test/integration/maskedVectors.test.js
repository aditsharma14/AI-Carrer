import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// R-33 / ADR 0014 on the real database: what is STORED as a resume's vectors comes from masked text, whether the
// resume arrives by upload or already exists (the backfill's refresh pass), and a recruiter can still find a
// candidate by name WITHOUT the name being able to influence any score. Runs in all three integration passes
// (flags off; service flags on and up; service flags on and down), because masking happens in Node before any call.
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const NAME = 'Aarav Bose';
const YEAR = '2012';
const RAW = `${NAME}\nBackend Engineer | Pune\n\nBackend Engineer with 4 years of experience building order-management APIs with Node.js and Redis.\nI studied B.Tech in Computer Science, Summit University (${YEAR}).`;
const EMPTY_STRUCTURE = { summary: '', skills: [], experience: [], education: [] };
const SECURITY = { suspicious: false, rules: [], redactions: 0, droppedSkills: [] };

describe('masked vectors and name search on the real database (R-33)', () => {
  let harness;
  let db;
  let ObjectId;
  let aiClient;
  let store;
  let embedOwner;
  let hashOf;
  let chunkResumeVersion;
  let backfill;
  let embeddingJobs;
  let embedResumeVersion;
  let resumeParse;
  let parser;
  let aiJobRepository;
  let queues;
  let QUEUE_NAMES;
  let cosine;
  const toRemove = [];

  const rowsOf = (versionId) => db('Embedding').find({ ownerId: versionId }).sort({ chunkIndex: 1 }).toArray();
  const textOf = (rows) => rows.map((r) => r.text).join('\n');

  async function seedResume(user, { rawText = RAW, structuredData = EMPTY_STRUCTURE } = {}) {
    const m = harness.mongoose;
    const version = await insertRaw(m, 'ResumeVersion', { orgId: user.organization.id, resumeId: null, rawText, structuredData, security: SECURITY });
    const resume = await insertRaw(m, 'Resume', { orgId: user.organization.id, userId: user.user.id, title: 'CV', source: 'upload', status: 'parsed', currentVersionId: version._id });
    await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    return { version: { ...version, resumeId: resume._id }, resume };
  }

  // What the stored vectors looked like BEFORE this change: chunked from the unmasked text.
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

  async function deliver(processor, type, orgId, payload) {
    const aiJob = await aiJobRepository.create({ orgId, type, createdBy: undefined, payload: { ...payload, v: 1 } });
    const data = { aiJobId: String(aiJob._id), orgId: String(orgId), ...payload, v: 1 };
    return processor({ data, attemptsMade: 0, opts: { attempts: 3 } });
  }

  beforeAll(async () => {
    harness = await startHarness();
    const m = harness.mongoose;
    ObjectId = m.Types.ObjectId;
    db = (name) => m.model(name).collection;
    aiClient = require('../../src/ai/client/aiClient');
    store = require('../../src/modules/retrieval/vectorStore.instance');
    ({ embedOwner, hashOf } = require('../../src/modules/retrieval/embedOwner'));
    ({ chunkResumeVersion } = require('../../src/ai/rag/chunking'));
    backfill = require('../../src/modules/retrieval/backfill');
    embeddingJobs = require('../../src/modules/retrieval/embeddingJobs');
    embedResumeVersion = require('../../src/queue/processors/embedResumeVersion.processor');
    resumeParse = require('../../src/queue/processors/resumeParse.processor');
    parser = require('../../src/ai/services/resumeParser.service');
    aiJobRepository = require('../../src/modules/aiJobs/aiJob.repository');
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    ({ cosine } = require('../../src/ai/rag/vectorCodec'));
  });
  beforeEach(async () => {
    await harness.reset(); // the backfill visits ALL tenants, so every test starts from an empty database
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MASK_PROTECTED_ATTRIBUTES;
  });
  afterAll(async () => {
    for (const job of toRemove) await job?.remove().catch(() => {});
    await harness.stop();
  });

  describe('a new upload', () => {
    it('stores vectors and chunk text made from masked text, and keeps the raw text on the version', async () => {
      const seeker = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const session = await login(harness, seeker);
      const zip = new JSZip();
      zip.file('word/document.xml', '<w:document><w:p><w:t>placeholder</w:t></w:p></w:document>');
      const form = new FormData();
      form.append('resume', new Blob([await zip.generateAsync({ type: 'nodebuffer' })], { type: DOCX }), 'cv.docx');
      const res = await fetch(`${harness.baseUrl}/resumes/upload`, { method: 'POST', headers: { authorization: `Bearer ${session.token}` }, body: form });
      const body = await res.json();
      expect(res.status).toBe(202);
      const parseJobs = await queues[QUEUE_NAMES.RESUME_PARSE].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active']);
      const parseJob = parseJobs.find((j) => j.data.aiJobId === body.jobId);
      toRemove.push(parseJob);

      // The parser's answer: the file's text (a name and a graduation year in it) and no structured chunks.
      vi.spyOn(parser, 'parseResume').mockResolvedValue({ rawText: RAW, structuredData: EMPTY_STRUCTURE, security: SECURITY });
      await resumeParse({ data: parseJob.data, attemptsMade: 0, opts: parseJob.opts });

      const version = await db('ResumeVersion').findOne({ resumeId: new ObjectId(body.resumeId) });
      expect(version.rawText).toContain(NAME); // kept for display
      expect(version.rawText).toContain(`(${YEAR})`);

      // The embed job the parse queued, run by the processor exactly as a worker would.
      const embedJobs = await queues[QUEUE_NAMES.EMBED_RESUME_VERSION].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active']);
      const embedJob = embedJobs.find((j) => j.data.resumeVersionId === String(version._id));
      expect(embedJob).toBeTruthy();
      toRemove.push(embedJob);
      await embedResumeVersion({ data: embedJob.data, attemptsMade: 0, opts: embedJob.opts });

      const rows = await rowsOf(version._id);
      expect(rows.length).toBeGreaterThan(0);
      expect(textOf(rows)).not.toContain('Aarav');
      expect(textOf(rows)).not.toContain('Bose');
      expect(textOf(rows)).not.toContain(YEAR);
      expect(textOf(rows)).toContain('[NAME]');
      expect(textOf(rows)).toContain('[YEAR]');
      expect(textOf(rows)).toContain('Node.js'); // the signal is still there
      // And they are exactly the chunks of the masked text, vector for vector.
      const expected = chunkResumeVersion(version);
      expect(rows.map((r) => r.contentHash)).toEqual(expected.map(hashOf));
      const vectors = await aiClient.embedMany(expected.map((c) => c.text), { inputType: 'document' });
      const stored = await store.listChunks({ orgId: seeker.organization.id, ownerType: 'resumeVersion', ownerIds: [String(version._id)] });
      stored.sort((a, b) => a.chunkIndex - b.chunkIndex).forEach((row, i) => expect(cosine(row.vector, vectors[i])).toBeGreaterThan(0.999999));
    });
  });

  describe('the backfill refresh pass', () => {
    async function twoTenantsWithLegacyVectors() {
      const a = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const b = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const ra = await seedResume(a);
      const rb = await seedResume(b, { rawText: RAW.replace(NAME, 'Kavya Iyer').replace(YEAR, '2009') });
      await embedAsBefore(a, ra.version);
      await embedAsBefore(b, rb.version);
      return { a, b, ra, rb };
    }

    it('without refresh, vectors made before masking are left alone (the documented limit)', async () => {
      const { ra } = await twoTenantsWithLegacyVectors();
      expect(textOf(await rowsOf(ra.version._id))).toContain('Aarav Bose'); // legacy rows carry the name

      const summary = await backfill.backfillEmbeddings({ mode: 'inline' });
      expect(summary.alreadyCurrent).toBe(2);
      expect(summary.refreshed).toBe(0);
      expect(textOf(await rowsOf(ra.version._id))).toContain('Aarav Bose');
    });

    it('inline refresh re-embeds only what changed, from masked text, in every tenant, and a second run does nothing', async () => {
      const { ra, rb } = await twoTenantsWithLegacyVectors();
      const before = await rowsOf(ra.version._id);

      const first = await backfill.backfillEmbeddings({ mode: 'inline', refresh: true });
      expect(first.refresh).toBe(true);
      expect(first.refreshed).toBe(2);
      expect(first.failed).toBe(0);

      for (const [seed, name, year] of [[ra, 'Aarav Bose', YEAR], [rb, 'Kavya Iyer', '2009']]) {
        const rows = await rowsOf(seed.version._id);
        expect(textOf(rows)).not.toContain(name.split(' ')[0]);
        expect(textOf(rows)).not.toContain(year);
        expect(textOf(rows)).toContain('[NAME]');
        const expected = chunkResumeVersion(seed.version);
        expect(rows.map((r) => r.contentHash)).toEqual(expected.map(hashOf)); // stale rows pruned, none left over
        const vectors = await aiClient.embedMany(expected.map((c) => c.text), { inputType: 'document' });
        const stored = await store.listChunks({ acrossOrgs: true, ownerType: 'resumeVersion', ownerIds: [String(seed.version._id)] });
        stored.sort((x, y) => x.chunkIndex - y.chunkIndex).forEach((row, i) => expect(cosine(row.vector, vectors[i])).toBeGreaterThan(0.999999));
      }
      expect((await rowsOf(ra.version._id)).map((r) => r.contentHash)).not.toEqual(before.map((r) => r.contentHash)); // they really changed

      const spy = vi.spyOn(aiClient, 'embedMany');
      const second = await backfill.backfillEmbeddings({ mode: 'inline', refresh: true });
      expect(second.refreshed).toBe(0);
      expect(spy).not.toHaveBeenCalled();
    });

    it('a resume whose vectors are already masked is not re-embedded by a refresh', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version } = await seedResume(u);
      await embedOwner({ orgId: u.organization.id, ownerType: 'resumeVersion', ownerId: version._id, chunks: chunkResumeVersion(version) }, { store });
      const spy = vi.spyOn(aiClient, 'embedMany');
      const summary = await backfill.backfillEmbeddings({ mode: 'inline', refresh: true });
      expect(summary.alreadyCurrent).toBe(1);
      expect(summary.refreshed).toBe(0);
      expect(spy).not.toHaveBeenCalled();
    });

    it('queue-mode refresh asks for an embed job for a complete owner only when refresh is set, and that job writes masked vectors', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version } = await seedResume(u);
      await embedAsBefore(u, version);
      const requested = vi.spyOn(embeddingJobs, 'requestResumeVersionEmbedding').mockResolvedValue();
      vi.spyOn(embeddingJobs, 'requestJobEmbedding').mockResolvedValue();
      const asked = () => requested.mock.calls.some(([, id]) => String(id) === String(version._id));

      await backfill.backfillEmbeddings({ mode: 'enqueue' });
      expect(asked()).toBe(false);

      const summary = await backfill.backfillEmbeddings({ mode: 'enqueue', refresh: true });
      expect(asked()).toBe(true);
      expect(summary.refreshRequested).toBe(1);

      await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(version._id) });
      const rows = await rowsOf(version._id);
      expect(textOf(rows)).not.toContain('Aarav');
      expect(textOf(rows)).not.toContain(YEAR);
      expect(rows.map((r) => r.contentHash)).toEqual(chunkResumeVersion(version).map(hashOf));
    });
  });

  describe('recruiter name search', () => {
    let recruiter;
    let session;
    let job;

    async function candidate(name, rawText, applyTo) {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker', name });
      const { version, resume } = await seedResume(u, { rawText });
      await embedOwner({ orgId: u.organization.id, ownerType: 'resumeVersion', ownerId: version._id, chunks: chunkResumeVersion(version) }, { store });
      const application = await insertRaw(harness.mongoose, 'Application', {
        orgId: applyTo.orgId,
        jobId: applyTo.jobId,
        candidateUserId: u.user.id,
        candidateOrgId: u.organization.id,
        resumeId: resume._id,
        status: 'applied',
        statusHistory: [{ from: null, to: 'applied', by: u.user.id, at: new Date() }],
      });
      return { ...u, version, application };
    }
    const makeJob = (owner) =>
      insertRaw(harness.mongoose, 'Job', {
        orgId: owner.organization.id,
        createdBy: owner.user.id,
        title: 'Backend Engineer',
        location: 'Remote',
        description: 'Build order-management APIs with Node.js and Redis',
        requirements: { skills: ['node.js'] },
        status: 'open',
        applicantCount: 0,
      });
    const search = (q, s = session) => s.request('GET', `/candidates/search?${new URLSearchParams({ q })}`);
    const scoreOf = (res, candidateId) => res.body.items.find((i) => i.candidateId === String(candidateId))?.score;

    beforeEach(async () => {
      recruiter = await createUserWithOrg(harness.mongoose, { role: 'recruiter', name: 'Rita Recruiter' });
      session = await login(harness, recruiter);
      job = await makeJob(recruiter);
    });

    it('lists a candidate whose display name the query names, and nobody else', async () => {
      const apply = { orgId: recruiter.organization.id, jobId: job._id };
      const sahil = await candidate('Sahil Reddy', RAW.replace(NAME, 'Sahil Reddy'), apply);
      await candidate('Kavya Iyer', RAW.replace(NAME, 'Kavya Iyer'), apply);

      for (const q of ['Sahil Reddy', 'sahil', 'reddy sahil', 'sah red']) {
        const res = await search(q);
        expect(res.status).toBe(200);
        expect(res.body.nameMatches.map((n) => n.candidateId)).toEqual([String(sahil.user.id)]);
        expect(res.body.nameMatches[0]).toMatchObject({ name: 'Sahil Reddy', status: 'applied', applicationId: String(sahil.application._id) });
      }
      expect((await search('sahil node.js')).body.nameMatches).toEqual([]); // not a name query: "node.js" is not part of any name
      expect((await search('Nobody Atall')).body.nameMatches).toEqual([]);
    });

    it('the name cannot influence the score or the rank: renaming an account changes who is listed, nothing else', async () => {
      const apply = { orgId: recruiter.organization.id, jobId: job._id };
      // Two different resumes, so the order is decided by content alone.
      const sahil = await candidate('Sahil Reddy', RAW.replace(NAME, 'Sahil Reddy'), apply);
      const kavya = await candidate('Kavya Iyer', RAW.replace(NAME, 'Kavya Iyer').replace('Node.js and Redis', 'Go and Kafka'), apply);

      const res = await search('Sahil Reddy');
      expect(res.body.items).toHaveLength(2);
      const evidence = res.body.items.flatMap((i) => i.evidence.map((e) => e.text)).join(' ');
      expect(evidence).not.toMatch(/Sahil|Reddy|Kavya|Iyer/); // no chunk that could be matched, ranked or shown holds a name
      expect(res.body.nameMatches.map((n) => n.candidateId)).toEqual([String(sahil.user.id)]);

      // Rename both accounts, swapping which one the query names. Same query, same resumes.
      await db('User').updateOne({ _id: sahil.user.id }, { $set: { name: 'Zed Zulu' } });
      await db('User').updateOne({ _id: kavya.user.id }, { $set: { name: 'Sahil Reddy' } });
      const again = await search('Sahil Reddy');
      expect(again.body.nameMatches.map((n) => n.candidateId)).toEqual([String(kavya.user.id)]); // the listing follows the display name
      for (const person of [sahil, kavya]) {
        expect(scoreOf(again, person.user.id)).toBeCloseTo(scoreOf(res, person.user.id), 7); // only Date.now() drift in the recency factor
        expect(again.body.items.find((i) => i.candidateId === String(person.user.id)).rank).toBe(res.body.items.find((i) => i.candidateId === String(person.user.id)).rank);
      }
      expect((await search('Zed Zulu')).body.nameMatches.map((n) => n.name)).toEqual(['Zed Zulu']);
    });

    it('is tenant-scoped like the rest: a candidate who applied elsewhere is never listed, and another recruiter cannot see this one', async () => {
      const rival = await createUserWithOrg(harness.mongoose, { role: 'recruiter', name: 'Rival Recruiter' });
      const rivalJob = await makeJob(rival);
      const rivalSession = await login(harness, rival);
      await candidate('Sahil Outsider', RAW, { orgId: rival.organization.id, jobId: rivalJob._id });
      const mine = await candidate('Sahil Reddy', RAW, { orgId: recruiter.organization.id, jobId: job._id });

      const res = await search('Sahil');
      expect(res.body.nameMatches.map((n) => n.name)).toEqual(['Sahil Reddy']);
      expect(res.body.nameMatches.map((n) => n.candidateId)).toEqual([String(mine.user.id)]);
      const theirs = await search('Sahil', rivalSession);
      expect(theirs.body.nameMatches.map((n) => n.name)).toEqual(['Sahil Outsider']);
    });
  });
});

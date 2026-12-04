import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { describeVectorStoreContract } from '../support/vectorStoreContract.js';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// RAG-01, group 1: persisted embeddings. Real MongoDB; nothing mocked except the embedding
// provider call where a test needs to count or fail it.
describe('persisted embeddings (RAG-01)', () => {
  let harness;
  let ObjectId;
  let db;
  let env;
  let aiClient;
  let store;
  let currentModel;
  let embedResumeVersion;
  let embedJob;
  let aiJobRepository;
  let backfill;
  const savedModel = {};

  const embeddings = (filter = {}) => db('Embedding').find(filter).toArray();
  const countEmb = (filter = {}) => db('Embedding').countDocuments(filter);

  async function seedVersion(user, { skills = ['go', 'node.js'], experience = 2 } = {}) {
    const m = harness.mongoose;
    const version = await insertRaw(m, 'ResumeVersion', {
      orgId: user.organization.id,
      resumeId: null,
      rawText: null,
      structuredData: {
        summary: 'Backend engineer',
        skills,
        experience: Array.from({ length: experience }, (_, i) => ({ title: `Dev ${i}`, company: `Co ${i}`, startDate: '2020', description: `built service ${i}` })),
        education: [],
      },
      security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
    });
    const resume = await insertRaw(m, 'Resume', { orgId: user.organization.id, userId: user.user.id, title: 'CV', source: 'manual', status: 'parsed', currentVersionId: version._id });
    await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    return { version, resume };
  }
  const seedJob = (user, over = {}) =>
    insertRaw(harness.mongoose, 'Job', {
      orgId: user.organization.id,
      createdBy: user.user.id,
      title: 'Backend Engineer',
      location: 'Remote',
      description: 'Build and run backend services in Go and Node.js',
      requirements: { skills: ['go'] },
      status: 'open',
      applicantCount: 0,
      ...over,
    });

  // What BullMQ hands a processor.
  async function deliver(processor, type, orgId, payload, { attemptsMade = 0 } = {}) {
    const aiJob = await aiJobRepository.create({ orgId, type, createdBy: undefined, payload: { ...payload, v: 1 } });
    const data = { aiJobId: String(aiJob._id), orgId: String(orgId), ...payload, v: 1 };
    return { aiJobId: String(aiJob._id), data, run: (n = attemptsMade) => processor({ data, attemptsMade: n, opts: { attempts: 3 } }) };
  }

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    ObjectId = m.Types.ObjectId;
    db = (name) => m.model(name).collection;
    env = require('../../src/config/env');
    aiClient = require('../../src/ai/client/aiClient');
    store = require('../../src/modules/retrieval/vectorStore.instance');
    ({ currentEmbeddingModel: currentModel } = require('../../src/ai/rag/embeddingModel'));
    embedResumeVersion = require('../../src/queue/processors/embedResumeVersion.processor');
    embedJob = require('../../src/queue/processors/embedJob.processor');
    aiJobRepository = require('../../src/modules/aiJobs/aiJob.repository');
    backfill = require('../../src/modules/retrieval/backfill');
    savedModel.value = env.ai.embeddingModel;
  });
  beforeEach(async () => {
    await harness.reset(); // every test starts from an empty database: the backfill visits ALL tenants
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    env.ai.embeddingModel = savedModel.value;
    await db('Embedding').deleteMany({});
  });
  afterAll(async () => {
    await harness.stop();
  });

  // The store, against the real MongoDB.
  describeVectorStoreContract('MongoVectorStore', {
    create: ({ maxCandidates } = {}) => require('../../src/ai/rag/mongoVectorStore').createMongoVectorStore(maxCandidates ? { maxCandidates } : {}),
    reset: async () => {
      await harness.mongoose.model('Embedding').collection.deleteMany({});
    },
    model: require('../../src/ai/rag/embeddingModel').currentEmbeddingModel(), // setup.js has already configured the stub
  });

  describe('embed jobs', () => {
    it('embeds every chunk of a resume version once, as Float32 vectors, tagged with the model', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version } = await seedVersion(u);
      const d = await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(version._id) });
      await d.run();

      const rows = await embeddings({ ownerId: version._id });
      expect(rows).toHaveLength(4); // summary, skills, two experiences
      expect(rows.map((r) => r.chunkIndex).sort()).toEqual([0, 1, 2, 3]);
      for (const row of rows) {
        expect(row.model).toBe(currentModel());
        expect(row.dimension).toBe(64);
        expect(row.vector.buffer.length).toBe(64 * 4); // Float32
        expect(String(row.orgId)).toBe(String(u.organization.id));
        expect(row.ownerType).toBe('resumeVersion');
      }
    });

    it('a duplicate delivery and a retry write each chunk once and call the provider once', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version } = await seedVersion(u);
      const spy = vi.spyOn(aiClient, 'embedMany');
      const d = await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(version._id) });

      await d.run(0);
      await d.run(0); // the same job delivered again: acknowledged, nothing redone
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await countEmb({ ownerId: version._id })).toBe(4);

      // A second AiJob for the same version (a retry from another trigger): finds everything stored.
      const again = await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(version._id) });
      await again.run(0);
      expect(spy).toHaveBeenCalledTimes(1); // no provider call: all chunks already stored
      expect(await countEmb({ ownerId: version._id })).toBe(4);
    });

    it('a failure after some chunks were written is repaired by the retry: no duplicates, only the missing chunks embedded', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version } = await seedVersion(u);
      const { embedOwner } = require('../../src/modules/retrieval/embedOwner');
      const { chunkResumeVersion } = require('../../src/ai/rag/chunking');
      const chunks = chunkResumeVersion(await db('ResumeVersion').findOne({ _id: version._id }));

      // Attempt 1 writes the first two chunks and then fails.
      const flaky = { ...store, upsert: async (records) => { await store.upsert(records.slice(0, 2)); throw new Error('connection lost'); } };
      await expect(embedOwner({ orgId: u.organization.id, ownerType: 'resumeVersion', ownerId: version._id, chunks }, { store: flaky })).rejects.toThrow('connection lost');
      expect(await countEmb({ ownerId: version._id })).toBe(2);

      const spy = vi.spyOn(aiClient, 'embedMany');
      await embedOwner({ orgId: u.organization.id, ownerType: 'resumeVersion', ownerId: version._id, chunks });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toHaveLength(2); // only the two that were missing
      expect(await countEmb({ ownerId: version._id })).toBe(4);
    });

    it('a failing provider fails the job attempt and writes nothing; no other provider is tried', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version } = await seedVersion(u);
      vi.spyOn(aiClient, 'embedMany').mockRejectedValue(new Error('provider down'));
      const d = await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(version._id) });
      await expect(d.run(0)).rejects.toThrow('provider down');
      expect(await countEmb({ ownerId: version._id })).toBe(0);
    });

    it('a job posting is embedded, and an edit replaces its stale chunks', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'recruiter' });
      const job = await seedJob(u);
      await (await deliver(embedJob, 'embed-job', u.organization.id, { jobId: String(job._id) })).run();
      const first = await embeddings({ ownerId: job._id });
      expect(first.map((r) => r.chunkType).sort()).toEqual(['job', 'job_skills']);

      await db('Job').updateOne({ _id: job._id }, { $set: { description: 'Now it is all about Kubernetes and Rust', 'requirements.skills': ['rust'] } });
      await (await deliver(embedJob, 'embed-job', u.organization.id, { jobId: String(job._id) })).run();
      const second = await embeddings({ ownerId: job._id });
      expect(second).toHaveLength(2); // the old text's chunks are gone, not accumulated
      expect(second.some((r) => /Kubernetes/.test(r.text))).toBe(true);
      expect(second.some((r) => /Build and run/.test(r.text))).toBe(false);
    });

    it('a resume edit makes a NEW version with its own embeddings; the old ones stay with the old version', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version: v1 } = await seedVersion(u, { skills: ['go'] });
      await (await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(v1._id) })).run();
      const { version: v2 } = await seedVersion(u, { skills: ['go', 'rust'], experience: 3 });
      await (await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(v2._id) })).run();

      expect(await countEmb({ ownerId: v1._id })).toBe(4);
      expect(await countEmb({ ownerId: v2._id })).toBe(5);
    });

    it('a deleted version is skipped, not an error', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const d = await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(new ObjectId()) });
      await expect(d.run()).resolves.toBeUndefined();
      expect(await countEmb()).toBe(0);
    });
  });

  describe('tenant isolation', () => {
    it('tenant B can never retrieve tenant A\'s vectors', async () => {
      const a = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const b = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version: va } = await seedVersion(a);
      const { version: vb } = await seedVersion(b);
      for (const [u, v] of [[a, va], [b, vb]]) {
        await (await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(v._id) })).run();
      }
      const queryVector = await aiClient.embed('Backend engineer', { inputType: 'query' });

      const asB = await store.search({ orgId: b.organization.id, ownerType: 'resumeVersion', queryVector, k: 50 });
      expect(asB.hits.length).toBeGreaterThan(0);
      expect(asB.hits.every((h) => h.ownerId === String(vb._id))).toBe(true);
      expect(asB.hits.some((h) => h.ownerId === String(va._id))).toBe(false);

      // Naming tenant A's owner while scoped to tenant B finds nothing.
      const named = await store.search({ orgId: b.organization.id, ownerType: 'resumeVersion', queryVector, k: 50, filter: { ownerIds: [va._id] } });
      expect(named.hits).toEqual([]);
      await expect(store.listChunks({ orgId: b.organization.id, ownerType: 'resumeVersion', ownerIds: [va._id] })).resolves.toEqual([]);
    });

    it('the cross-tenant path reaches only the owners it is handed, never "all candidates"', async () => {
      const a = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const b = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version: va } = await seedVersion(a);
      const { version: vb } = await seedVersion(b);
      for (const [u, v] of [[a, va], [b, vb]]) {
        await (await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(v._id) })).run();
      }
      const queryVector = await aiClient.embed('Backend engineer', { inputType: 'query' });

      const handed = await store.search({ acrossOrgs: true, ownerType: 'resumeVersion', filter: { ownerIds: [va._id] }, queryVector, k: 50 });
      expect(handed.hits.length).toBeGreaterThan(0);
      expect(handed.hits.every((h) => h.ownerId === String(va._id))).toBe(true);
      await expect(store.search({ acrossOrgs: true, ownerType: 'resumeVersion', queryVector, k: 50 })).rejects.toThrow(/ownerIds/);
    });
  });

  describe('a change of embedding model', () => {
    it('leaves the old vectors unused, and the backfill replaces them; a second run does nothing', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version } = await seedVersion(u);
      const recruiter = await createUserWithOrg(harness.mongoose, { role: 'recruiter' });
      const job = await seedJob(recruiter);
      await (await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(version._id) })).run();
      await (await deliver(embedJob, 'embed-job', recruiter.organization.id, { jobId: String(job._id) })).run();
      const oldModel = currentModel();
      expect(await countEmb({ model: oldModel })).toBe(6);

      // The operator switches the model. Same dimension on purpose: only the model name tells them apart.
      env.ai.embeddingModel = 'stub-64-v2';
      const newModel = currentModel();
      expect(newModel).not.toBe(oldModel);
      const queryVector = await aiClient.embed('Backend engineer', { inputType: 'query' });

      const during = await store.search({ orgId: u.organization.id, ownerType: 'resumeVersion', queryVector, k: 20 });
      expect(during.hits).toEqual([]); // old-model vectors are ignored, not mixed in

      const first = await backfill.backfillEmbeddings({ mode: 'inline' });
      expect(first.model).toBe(newModel);
      expect(first.embedded).toBeGreaterThanOrEqual(2);
      expect(first.failed).toBe(0);
      expect(await countEmb({ model: oldModel })).toBe(0); // replaced
      expect(await countEmb({ model: newModel })).toBe(6);
      const after = await store.search({ orgId: u.organization.id, ownerType: 'resumeVersion', queryVector, k: 20 });
      expect(after.hits.length).toBeGreaterThan(0);

      const spy = vi.spyOn(aiClient, 'embedMany');
      const second = await backfill.backfillEmbeddings({ mode: 'inline' });
      expect(second.embedded).toBe(0);
      expect(second.alreadyCurrent).toBeGreaterThanOrEqual(2);
      expect(spy).not.toHaveBeenCalled();
      expect(await countEmb()).toBe(6);
    });

    it('the backfill in queue mode asks for an embed job per owner without vectors, and for none when complete', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version } = await seedVersion(u);
      const embeddingJobs = require('../../src/modules/retrieval/embeddingJobs');
      const requested = vi.spyOn(embeddingJobs, 'requestResumeVersionEmbedding').mockResolvedValue();
      vi.spyOn(embeddingJobs, 'requestJobEmbedding').mockResolvedValue();

      const first = await backfill.backfillEmbeddings({ mode: 'enqueue' });
      expect(requested.mock.calls.some(([, id]) => String(id) === String(version._id))).toBe(true);
      expect(first.failed).toBe(0);

      await (await deliver(embedResumeVersion, 'embed-resume-version', u.organization.id, { resumeVersionId: String(version._id) })).run();
      requested.mockClear();
      await backfill.backfillEmbeddings({ mode: 'enqueue' });
      expect(requested.mock.calls.some(([, id]) => String(id) === String(version._id))).toBe(false);
    });
  });

  describe('deletion', () => {
    it('deleting a resume over HTTP deletes the vectors of its versions, and only those', async () => {
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const { version, resume } = await seedVersion(u);
      const { version: otherVersion } = await seedVersion(other);
      for (const [owner, v] of [[u, version], [other, otherVersion]]) {
        await (await deliver(embedResumeVersion, 'embed-resume-version', owner.organization.id, { resumeVersionId: String(v._id) })).run();
      }
      expect(await countEmb({ ownerId: version._id })).toBe(4);

      const session = await login(harness, u);
      const res = await session.request('DELETE', `/resumes/${resume._id}`);
      expect(res.status).toBe(204);

      expect(await countEmb({ ownerId: version._id })).toBe(0);
      expect(await countEmb({ ownerId: otherVersion._id })).toBe(4);
    });

    it('deleteByOwner on the store removes a job\'s vectors', async () => {
      const recruiter = await createUserWithOrg(harness.mongoose, { role: 'recruiter' });
      const job = await seedJob(recruiter);
      await (await deliver(embedJob, 'embed-job', recruiter.organization.id, { jobId: String(job._id) })).run();
      expect(await countEmb({ ownerId: job._id })).toBe(2);
      await store.deleteByOwner({ orgId: recruiter.organization.id, ownerType: 'job', ownerId: job._id });
      expect(await countEmb({ ownerId: job._id })).toBe(0);
    });
  });
});

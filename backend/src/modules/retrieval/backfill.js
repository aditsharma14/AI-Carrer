const Resume = require('../resumes/resume.model');
const Job = require('../jobs/job.model');
const resumeRepository = require('../resumes/resume.repository');
const jobRepository = require('../jobs/job.repository');
const { chunkResumeVersion, chunkJob } = require('../../ai/rag/chunking');
const { currentEmbeddingModel } = require('../../ai/rag/embeddingModel');
const { embedOwner } = require('./embedOwner');
const embeddingJobs = require('./embeddingJobs');
const defaultStore = require('./vectorStore.instance');

// Brings every owner's vectors up to the CURRENT embedding model (RAG-01). Run it after the
// first deploy of this feature and again after changing EMBEDDING_PROVIDER / EMBEDDING_MODEL.
//
// Safe to run twice (or at once from two places): it only ever
//   1. embeds an owner that has NO vectors under the current model (inline: through the same
//      idempotent embedOwner the job uses; enqueue: by queuing that job), and
//   2. deletes vectors of OTHER models for an owner that already has current ones, so old
//      vectors are replaced, never mixed in and never left to grow.
// Owners already complete are left alone: a second run does nothing.
//
// Scope: the current version of every resume, and every open job. Older resume versions are
// history, not searched.
const BATCH = 200;

async function* batches(cursor, size) {
  let batch = [];
  for await (const doc of cursor) {
    batch.push(doc);
    if (batch.length >= size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length) yield batch;
}

async function backfillEmbeddings({ mode = 'enqueue', store = defaultStore, embedMany, log = () => {} } = {}) {
  const model = currentEmbeddingModel();
  const summary = { model, mode, owners: 0, embedded: 0, alreadyCurrent: 0, staleModelCleaned: 0, failed: 0 };

  async function handle(ownerType, owners) {
    const ids = owners.map((o) => o.ownerId);
    const done = new Set(await store.ownersWithVectors({ acrossOrgs: true, ownerType, ownerIds: ids, model }));
    for (const owner of owners) {
      summary.owners += 1;
      try {
        if (done.has(String(owner.ownerId))) {
          summary.alreadyCurrent += 1;
          const { deleted } = await store.deleteByOwner({ orgId: owner.orgId, ownerType, ownerId: owner.ownerId, exceptModel: model });
          summary.staleModelCleaned += deleted;
          continue;
        }
        if (mode === 'inline') {
          const chunks = await owner.chunks();
          if (chunks.length === 0) continue;
          await embedOwner({ orgId: owner.orgId, ownerType, ownerId: owner.ownerId, chunks }, { store, ...(embedMany ? { embedMany } : {}) });
          await store.deleteByOwner({ orgId: owner.orgId, ownerType, ownerId: owner.ownerId, exceptModel: model });
        } else if (ownerType === 'resumeVersion') {
          await embeddingJobs.requestResumeVersionEmbedding(owner.orgId, owner.ownerId, owner.createdBy);
        } else {
          await embeddingJobs.requestJobEmbedding(owner.orgId, owner.ownerId, owner.createdBy);
        }
        summary.embedded += 1;
      } catch (err) {
        summary.failed += 1;
        log(`failed ${ownerType} ${owner.ownerId}: ${err.message}`);
      }
    }
  }

  // Cross-tenant by nature: this is an operator tool that visits every tenant.
  const resumes = Resume.find({ currentVersionId: { $ne: null } }, 'orgId userId currentVersionId', { allowCrossTenant: true }).lean().cursor();
  for await (const batch of batches(resumes, BATCH)) {
    await handle(
      'resumeVersion',
      batch.map((r) => ({
        orgId: r.orgId,
        ownerId: r.currentVersionId,
        createdBy: r.userId,
        chunks: async () => chunkResumeVersion(await resumeRepository.findVersionByIdScoped(r.orgId, r.currentVersionId)),
      }))
    );
  }

  const jobs = Job.find({ status: 'open' }, 'orgId createdBy', { allowCrossTenant: true }).lean().cursor();
  for await (const batch of batches(jobs, BATCH)) {
    await handle(
      'job',
      batch.map((j) => ({
        orgId: j.orgId,
        ownerId: j._id,
        createdBy: j.createdBy,
        chunks: async () => chunkJob(await jobRepository.findByIdScoped(j.orgId, j._id)),
      }))
    );
  }

  return summary;
}

module.exports = { backfillEmbeddings };

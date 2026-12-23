const { errorMessage } = require('../../lib/errorMessage');
const Resume = require('../resumes/resume.model');
const Job = require('../jobs/job.model');
const resumeRepository = require('../resumes/resume.repository');
const jobRepository = require('../jobs/job.repository');
const { chunkResumeVersion, chunkJob } = require('../../ai/rag/chunking');
const { currentEmbeddingModel } = require('../../ai/rag/embeddingModel');
const { embedOwner } = require('./embedOwner');
const { namesByUserId } = require('./accountNames');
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
// REFRESH (opt-in, `refresh: true` / `--refresh`). The above leaves an owner that already has current-model
// vectors alone, which is right after a model change but wrong after a change to WHAT is embedded: the
// masking of names and graduation years (ADR 0014) altered the chunk text of every resume, and vectors stored
// before it were made from unmasked text. With refresh, every current resume version is passed through
// embedOwner again even when it is complete. embedOwner compares each chunk's content hash, so only chunks
// whose text changed are embedded again, stale rows are pruned, and an unchanged resume costs reads only.
// Resumes only: job text is not masked. In enqueue mode the embed job (which calls embedOwner) is requested instead.
//
// Scope: the current version of every resume, and every open job. Older resume versions are
// history, not searched.
const BATCH = 200;

/**
 * @param {import("mongoose").Cursor<{ orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; title: string; source: "upload" | "manual"; status: "processing" | "parsed" | "failed_needs_review"; currentVersionId?: import("mongoose").Types.ObjectId | null | undefined; createdAt: NativeDate; updatedAt: NativeDate; } & { _id: import("mongoose").Types.ObjectId; } & { __v: number; } & Required<{ _id: import("mongoose").Types.ObjectId; }>, import("mongoose").QueryOptions<{ orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; title: string; source: "upload" | "manual"; status: "processing" | "parsed" | "failed_needs_review"; currentVersionId?: import("mongoose").Types.ObjectId | null | undefined; createdAt: NativeDate; updatedAt: NativeDate; } & { _id: import("mongoose").Types.ObjectId; } & { __v: number; } & Required<{ _id: import("mongoose").Types.ObjectId; }>>, ({ orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; title: string; source: "upload" | "manual"; status: "processing" | "parsed" | "failed_needs_review"; currentVersionId?: import("mongoose").Types.ObjectId | null | undefined; createdAt: NativeDate; updatedAt: NativeDate; } & { _id: import("mongoose").Types.ObjectId; } & { __v: number; } & Required<{ _id: import("mongoose").Types.ObjectId; }>) | null> | import("mongoose").Cursor<{ orgId: import("mongoose").Types.ObjectId; title: string; status: "draft" | "open" | "closed"; description: string; createdBy: import("mongoose").Types.ObjectId; location: string; employmentType: "full_time" | "part_time" | "contract" | "internship"; applicantCount: number; requirements?: { skills: string[]; } | null | undefined; createdAt: NativeDate; updatedAt: NativeDate; } & { _id: import("mongoose").Types.ObjectId; } & { __v: number; } & Required<{ _id: import("mongoose").Types.ObjectId; }>, import("mongoose").QueryOptions<{ orgId: import("mongoose").Types.ObjectId; title: string; status: "draft" | "open" | "closed"; description: string; createdBy: import("mongoose").Types.ObjectId; location: string; employmentType: "full_time" | "part_time" | "contract" | "internship"; applicantCount: number; requirements?: { skills: string[]; } | null | undefined; createdAt: NativeDate; updatedAt: NativeDate; } & { _id: import("mongoose").Types.ObjectId; } & { __v: number; } & Required<{ _id: import("mongoose").Types.ObjectId; }>>, ({ orgId: import("mongoose").Types.ObjectId; title: string; status: "draft" | "open" | "closed"; description: string; createdBy: import("mongoose").Types.ObjectId; location: string; employmentType: "full_time" | "part_time" | "contract" | "internship"; applicantCount: number; requirements?: { skills: string[]; } | null | undefined; createdAt: NativeDate; updatedAt: NativeDate; } & { _id: import("mongoose").Types.ObjectId; } & { __v: number; } & Required<{ _id: import("mongoose").Types.ObjectId; }>) | null>} cursor
 * @param {number} size
 */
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

/**
 * @param {{ mode?: any, refresh?: any, store?: any, embedMany?: any, log?: any }} param0
 */
async function backfillEmbeddings({ mode = 'enqueue', refresh = false, store = defaultStore, embedMany, log = () => {} } = {}) {
  const model = currentEmbeddingModel();
  const summary = { model, mode, refresh, owners: 0, embedded: 0, alreadyCurrent: 0, staleModelCleaned: 0, refreshed: 0, refreshRequested: 0, failed: 0 };

  /**
   * @param {string} ownerType
   * @param {any[]} owners
   */
  async function handle(ownerType, owners) {
    const ids = owners.map((/** @type {{ ownerId: any; }} */ o) => o.ownerId);
    const done = new Set(await store.ownersWithVectors({ acrossOrgs: true, ownerType, ownerIds: ids, model }));
    for (const owner of owners) {
      summary.owners += 1;
      try {
        if (done.has(String(owner.ownerId))) {
          summary.alreadyCurrent += 1;
          const { deleted } = await store.deleteByOwner({ orgId: owner.orgId, ownerType, ownerId: owner.ownerId, exceptModel: model });
          summary.staleModelCleaned += deleted;
          if (refresh && ownerType === 'resumeVersion') {
            if (mode === 'inline') {
              const chunks = await owner.chunks();
              if (chunks.length > 0) {
                const result = await embedOwner({ orgId: owner.orgId, ownerType, ownerId: owner.ownerId, chunks }, { store, ...(embedMany ? { embedMany } : {}) });
                if (result.embedded > 0 || result.pruned > 0) summary.refreshed += 1;
              }
            } else {
              await embeddingJobs.requestResumeVersionEmbedding(owner.orgId, owner.ownerId, owner.createdBy);
              summary.refreshRequested += 1;
            }
          }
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
        log(`failed ${ownerType} ${owner.ownerId}: ${errorMessage(err)}`);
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
        ownerId: /** @type {any} */ (r).currentVersionId,
        createdBy: /** @type {any} */ (r).userId,
        chunks: async () => chunkResumeVersion(await resumeRepository.findVersionByIdScoped(r.orgId, /** @type {any} */ (r).currentVersionId), { names: (await namesByUserId([/** @type {any} */ (r).userId])).get(String(/** @type {any} */ (r).userId)) ?? [] }),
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
        createdBy: /** @type {any} */ (j).createdBy,
        chunks: async () => chunkJob(/** @type {any} */ (await jobRepository.findByIdScoped(j.orgId, j._id))),
      }))
    );
  }

  return summary;
}

module.exports = { backfillEmbeddings };

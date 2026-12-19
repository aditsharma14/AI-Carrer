// The VectorStore interface (RAG-01). Everything that needs similarity search goes through
// this, so the storage can change (see docs/adr/0009) without touching the callers. The
// contract tests (test/support/vectorStoreContract.js) are written against this shape, so a
// second implementation can reuse them.
//
// Records are `{ orgId, ownerType, ownerId, chunkIndex, chunkType, text, contentHash, model,
// dimension, vector }` where vector is an array of numbers.
//
//   upsert(records)                      -> { inserted, existing }. Idempotent: a record whose
//                                           (owner, chunkIndex, model, contentHash) is already
//                                           stored is left alone and never rewritten.
//   search({ orgId, ownerType, queryVector, k, model, filter })
//                                        -> { hits, scanned, truncated }. Tenant-scoped: only
//                                           vectors with this orgId, this ownerType and this
//                                           model and dimension are considered. filter.ownerIds
//                                           narrows to some owners. hits are the k best chunks,
//                                           best first: { id, ownerId, chunkIndex, chunkType,
//                                           text, score }. `truncated` says the candidate cap
//                                           cut the scan short.
//   search({ acrossOrgs: true, ownerType, filter: { ownerIds }, ... })
//                                        -> the same, but across organizations, ONLY for the
//                                           listed owners. The explicit, auditable way to read
//                                           another tenant's vectors (a candidate's resume for
//                                           a recruiter who has their application, an open job
//                                           for a seeker). ownerIds is required.
//   listChunks({ orgId | acrossOrgs, ownerType, ownerIds, model })
//                                        -> chunks WITH their vectors for those owners.
//   ownersWithVectors({ orgId | acrossOrgs, ownerType, ownerIds, model })
//                                        -> the subset of ownerIds that have any vector under
//                                           this model.
//   prune({ orgId, ownerType, ownerId, model, keep })
//                                        -> delete this owner's vectors under `model` except
//                                           the listed [{ chunkIndex, contentHash }].
//   deleteByOwner({ orgId, ownerType, ownerId, exceptModel })
//                                        -> delete all of an owner's vectors (all models, or all
//                                           but exceptModel).
const METHODS = ['upsert', 'search', 'listChunks', 'ownersWithVectors', 'prune', 'deleteByOwner'];

/**
 * @param {{ [x: string]: any; }} store
 */
function assertVectorStore(store) {
  for (const method of METHODS) {
    if (typeof store[method] !== 'function') throw new Error(`VectorStore is missing ${method}()`);
  }
  return store;
}

module.exports = { METHODS, assertVectorStore };

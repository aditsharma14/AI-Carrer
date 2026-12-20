const Embedding = require('../../modules/retrieval/embedding.model');
const { encodeVector, decodeVector, cosine } = require('./vectorCodec');
const { currentEmbeddingModel } = require('./embeddingModel');
const { assertVectorStore } = require('./vectorStore');
const env = require('../../config/env');
const metrics = require('../../lib/metrics');

// MongoDB implementation: pre-filter in the database by tenant, owner type and model, then
// rank by cosine in the application. This is exact (no approximation) and needs no extra
// service; it is bounded by a HARD CAP on how many candidate chunks one query may load.
// Above that cap the answer is flagged `truncated`, and docs/adr/0009 says at what size
// Atlas Vector Search (or another index) becomes the better tool.
const DEFAULT_K = 10;
const MAX_OWNER_IDS = 2000;

/**
 * @param {{ orgId: any, acrossOrgs: any, ownerType: any, ownerIds: any, model: any }} param0
 */
function scopeFilter({ orgId, acrossOrgs, ownerType, ownerIds, model }) {
  if (!ownerType) throw new Error('VectorStore: ownerType is required');
  const filter = { ownerType, model: model || currentEmbeddingModel() };
  if (acrossOrgs) {
    // The explicit cross-tenant read. It must name its owners: never "everything".
    if (!ownerIds || ownerIds.length === 0) throw new Error('VectorStore: acrossOrgs requires a non-empty ownerIds');
    if (ownerIds.length > MAX_OWNER_IDS) throw new Error(`VectorStore: at most ${MAX_OWNER_IDS} ownerIds per query`);
    /** @type {any} */ (filter).ownerId = { $in: ownerIds };
    return { filter, options: { allowCrossTenant: true } };
  }
  if (!orgId) throw new Error('VectorStore: orgId is required (or acrossOrgs with ownerIds)');
  /** @type {any} */ (filter).orgId = orgId;
  if (ownerIds) /** @type {any} */ (filter).ownerId = { $in: ownerIds };
  return { filter, options: {} };
}

function createMongoVectorStore({ maxCandidates = env.retrieval?.maxCandidates ?? 5000 } = {}) {
  const store = {
    /**
     * @param {any[]} records
     */
    async upsert(records) {
      if (records.length === 0) return { inserted: 0, existing: 0 };
      const ops = records.map((/** @type {{ orgId: any; ownerType: any; ownerId: any; chunkIndex: any; model: any; contentHash: any; chunkType: any; text: any; dimension: any; vector: string | any[]; }} */ r) => ({
        updateOne: {
          filter: { orgId: r.orgId, ownerType: r.ownerType, ownerId: r.ownerId, chunkIndex: r.chunkIndex, model: r.model, contentHash: r.contentHash },
          // $setOnInsert: a chunk already stored is never rewritten.
          update: {
            $setOnInsert: {
              chunkType: r.chunkType,
              text: r.text,
              dimension: r.dimension ?? r.vector.length,
              vector: encodeVector(/** @type {any} */ (r.vector)),
              createdAt: new Date(),
            },
          },
          upsert: true,
        },
      }));
      const res = await Embedding.bulkWrite(ops, { ordered: false });
      const inserted = res.upsertedCount || 0;
      return { inserted, existing: records.length - inserted };
    },

    /**
     * @param {{ orgId: any, acrossOrgs: any, ownerType: any, queryVector: any, k?: any, model: any, filter?: any }} param0
     */
    async search({ orgId, acrossOrgs, ownerType, queryVector, k = DEFAULT_K, model, filter: extra = {} }) {
      const { filter, options } = scopeFilter({ orgId, acrossOrgs, ownerType, ownerIds: extra.ownerIds, model });
      /** @type {any} */ (filter).dimension = queryVector.length; // a different dimension is a different model
      const started = process.hrtime.bigint();
      const rows = await Embedding.find(filter, null, options)
        .select('ownerId chunkIndex chunkType text vector')
        .limit(maxCandidates + 1)
        .lean();
      const truncated = rows.length > maxCandidates;
      const scanned = truncated ? maxCandidates : rows.length;

      const hits = rows
        .slice(0, scanned)
        .map((row) => ({
          id: String(row._id),
          ownerId: String(row.ownerId),
          chunkIndex: row.chunkIndex,
          chunkType: row.chunkType,
          text: row.text,
          score: cosine(queryVector, decodeVector(row.vector)),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, k);
      metrics.observeVectorSearch({ store: 'mongodb', seconds: Number(process.hrtime.bigint() - started) / 1e9, truncated });
      return { hits, scanned, truncated };
    },

    /**
     * @param {{ orgId: any, acrossOrgs: any, ownerType: any, ownerIds: any, model: any }} param0
     */
    async listChunks({ orgId, acrossOrgs, ownerType, ownerIds, model }) {
      const { filter, options } = scopeFilter({ orgId, acrossOrgs, ownerType, ownerIds, model });
      const rows = await Embedding.find(filter, null, options).sort({ ownerId: 1, chunkIndex: 1 }).limit(maxCandidates).lean();
      return rows.map((row) => ({
        id: String(row._id),
        ownerId: String(row.ownerId),
        chunkIndex: row.chunkIndex,
        chunkType: row.chunkType,
        text: row.text,
        contentHash: row.contentHash,
        vector: decodeVector(row.vector),
      }));
    },

    /**
     * @param {{ orgId: any, acrossOrgs: any, ownerType: any, ownerIds: any, model: any }} param0
     */
    async ownersWithVectors({ orgId, acrossOrgs, ownerType, ownerIds, model }) {
      const { filter, options } = scopeFilter({ orgId, acrossOrgs, ownerType, ownerIds, model });
      const found = await Embedding.distinct('ownerId', filter, options);
      return found.map(String);
    },

    /**
     * @param {{ orgId: any, ownerType: any, ownerId: any, model: any, keep: any }} param0
     */
    async prune({ orgId, ownerType, ownerId, model, keep }) {
      const filter = { orgId, ownerType, ownerId, model: model || currentEmbeddingModel() };
      if (keep.length > 0) /** @type {any} */ (filter).$nor = keep.map((/** @type {{ chunkIndex: any; contentHash: any; }} */ k) => ({ chunkIndex: k.chunkIndex, contentHash: k.contentHash }));
      const res = await Embedding.deleteMany(filter);
      return { deleted: res.deletedCount };
    },

    /**
     * @param {{ orgId: any, ownerType: any, ownerId: any, exceptModel: any }} param0
     */
    async deleteByOwner({ orgId, ownerType, ownerId, exceptModel }) {
      const filter = { orgId, ownerType, ownerId };
      if (exceptModel) /** @type {any} */ (filter).model = { $ne: exceptModel };
      const res = await Embedding.deleteMany(filter);
      return { deleted: res.deletedCount };
    },
  };
  return assertVectorStore(store);
}

module.exports = { createMongoVectorStore, MAX_OWNER_IDS };

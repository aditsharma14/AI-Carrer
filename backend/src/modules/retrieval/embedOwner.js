const crypto = require('crypto');
const aiClient = require('../../ai/client/aiClient');
const logger = require('../../config/logger');
const { currentEmbeddingModel } = require('../../ai/rag/embeddingModel');
const defaultStore = require('./vectorStore.instance');

const hashOf = (/** @type {{ type: any; text: any; }} */ chunk) => crypto.createHash('sha256').update(`${chunk.type}\n${chunk.text}`).digest('hex');

// Embeds the chunks of ONE owner (a resume version or a job) and stores them, once.
//
// Idempotent, so a retry, a duplicate delivery and the backfill can all call it freely:
//   - a chunk already stored under the current model with the same content hash is not
//     embedded again and not rewritten (the unique index is the backstop for a race);
//   - one provider call embeds every missing chunk together;
//   - chunks of this owner that are no longer part of it (a job whose description changed)
//     are removed, under the current model only.
// Vectors of another model are left alone here: they are ignored by every query and are
// replaced by the backfill (see backfill.js). No fallback to another embedding provider:
// if the provider fails the job fails and is retried, because mixing models would corrupt
// every ranking.
/**
 * @param {{ orgId?: any, ownerType?: any, ownerId?: any, chunks?: any }} param0
 */
async function embedOwner({ orgId, ownerType, ownerId, chunks }, { store = defaultStore, embedMany = aiClient.embedMany } = {}) {
  const model = currentEmbeddingModel();
  const wanted = chunks.map((/** @type {{ type: any; text: any; }} */ chunk, /** @type {any} */ chunkIndex) => ({ chunkIndex, chunkType: chunk.type, text: chunk.text, contentHash: hashOf(chunk) }));

  const stored = await store.listChunks({ orgId, ownerType, ownerIds: [ownerId], model });
  const have = new Set(stored.map((/** @type {{ chunkIndex: any; contentHash: any; }} */ c) => `${c.chunkIndex}:${c.contentHash}`));
  const missing = wanted.filter((/** @type {{ chunkIndex: any; contentHash: any; }} */ w) => !have.has(`${w.chunkIndex}:${w.contentHash}`));

  let inserted = 0;
  if (missing.length > 0) {
    const vectors = await embedMany(missing.map((/** @type {{ text: any; }} */ m) => m.text), { inputType: 'document' });
    if (vectors.length !== missing.length) throw new Error(`embedding provider returned ${vectors.length} vectors for ${missing.length} chunks`);
    const dimension = vectors[0].length;
    const result = await store.upsert(
      missing.map((/** @type {any} */ m, /** @type {string | number} */ i) => ({ orgId, ownerType, ownerId, ...m, model, dimension, vector: vectors[i] }))
    );
    inserted = result.inserted;
  }

  const { deleted } = await store.prune({ orgId, ownerType, ownerId, model, keep: wanted.map((/** @type {{ chunkIndex: any; contentHash: any; }} */ w) => ({ chunkIndex: w.chunkIndex, contentHash: w.contentHash })) });
  logger.info('embedded owner', { ownerType, ownerId: String(ownerId), chunks: wanted.length, embedded: inserted, reused: wanted.length - missing.length, pruned: deleted, model });
  return { chunks: wanted.length, embedded: inserted, reused: wanted.length - missing.length, pruned: deleted, model };
}

module.exports = { embedOwner, hashOf };

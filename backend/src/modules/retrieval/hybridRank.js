const { bm25Rank } = require('../../ai/rag/lexical');
const { reciprocalRankFusion } = require('../../ai/rag/fusion');
const { getClient } = require('../../ai/serviceClient');
const env = require('../../config/env');

// '<ownerId>:<chunkIndex>' -> ownerId (everything before the LAST colon).
const ownerOf = (/** @type {string | string[]} */ chunkId) => chunkId.slice(0, chunkId.lastIndexOf(':'));
// Owners ordered by their best chunk: first sight in a best-first list.
const ownerOrder = (/** @type {any[]} */ chunkIds) => [...new Set(chunkIds.map(ownerOf))];

// The ranking half of recruiter search, in JavaScript: BM25 over the chunk texts, then reciprocal rank fusion of the
// owners' lexical order with the owners' vector order. `vectorChunkIds` is the vector hits' chunk ids, best first, or null
// when semantic ranking is unavailable (the answer is then lexical only). Returns the lexical chunk ranking and the fused
// owner ranking. The Python service computes the same thing (ai_service/capabilities/hybrid.py) and a parity test proves it.
/**
 * @param {{ query: any, chunks: any, vectorChunkIds: any }} param0
 */
function rankHybridLocal({ query, chunks, vectorChunkIds }) {
  const lexicalChunks = bm25Rank(query, chunks);
  const rankings = [ownerOrder(lexicalChunks.map((c) => c.id))];
  if (vectorChunkIds) rankings.push(ownerOrder(vectorChunkIds));
  return { lexicalChunks, fused: reciprocalRankFusion(rankings) };
}

// Behind AI_SERVICE_RETRIEVAL: the service does the ranking; any failure falls back to rankHybridLocal. `chunks` are only
// the chunks of candidates this caller may search: tenant scoping happened before this call.
/**
 * @param {{ query: any, chunks: any, vectorHits: any }} param0
 */
async function rankHybrid({ query, chunks, vectorHits }) {
  const vectorChunkIds = vectorHits ? vectorHits.map((/** @type {{ id: any; }} */ h) => h.id) : null;
  const local = () => rankHybridLocal({ query, chunks, vectorChunkIds });
  const { result } = await getClient().run('retrieval.hybrid', {
    enabled: env.aiService.flags.retrieval,
    /**
     * @param {{ id: any, text: any }} param0
     * @param {{ id: any, score: any }} param0
     */
    payload: /** @type {any} */ { query, chunks: chunks.map((/** @type {any} */ { id, text }) => (/** @type {any} */ { id, text })), vectorHits: vectorHits ? vectorHits.map((/** @type {any} */ { id, score }) => ({ id, score })) : null },
    fallback: async () => local(),
  });
  // The local result is already in this shape; the service's is { lexicalChunks, fused } with plain objects.
  return result;
}

module.exports = { rankHybrid, rankHybridLocal, ownerOf, ownerOrder };

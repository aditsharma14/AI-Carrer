const crypto = require('crypto');
const aiClient = require('../../ai/client/aiClient');
const { withCache } = require('../../ai/cache/aiCache');

const QUERY_VECTOR_TTL_SECONDS = 60 * 60;

// The vector for a search query: ONE embedding call per distinct query, cached (the cache
// key is namespaced by embedding provider and model, so a vector is never reused across
// models). Stored documents are never embedded here; their vectors are already persisted.
/**
 * @param {any} text
 */
async function embedQuery(text) {
  const normalized = String(text).trim().toLowerCase().replace(/\s+/g, ' ');
  const key = `query-vector:${crypto.createHash('sha256').update(normalized).digest('hex')}`;
  return withCache(key, QUERY_VECTOR_TTL_SECONDS, () => aiClient.embed(normalized, { inputType: 'query' }));
}

module.exports = { embedQuery };

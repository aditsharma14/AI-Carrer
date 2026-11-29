const { cacheConnection } = require('../../config/redis');
const logger = require('../../config/logger');
const env = require('../../config/env');

// Generic cache-or-compute wrapper. Every AI service builds its own cache key
// (it's the only layer that knows what makes two requests "the same" — a
// resume score's key depends on resumeVersionId+jobId, a coaching reply's key
// depends on the user+question) and wraps its aiClient call in this.
//
// This is the single highest-leverage cost-control lever in the whole AI
// layer: a cache hit costs one Redis round-trip; a cache miss costs a billed
// LLM call. Same code path either way — callers never need to know which happened.
// Namespaced by provider + model: a result cached while running on the stub
// (or an older model) must never be served after switching to a real one.
function namespaced(cacheKey) {
  return `ai:${env.ai.provider}:${env.ai.model}:${env.ai.embeddingProvider}:${env.ai.embeddingModel}:${cacheKey}`;
}

async function withCache(rawKey, ttlSeconds, computeFn) {
  const cacheKey = namespaced(rawKey);

  // The cache only ever saves money; it must never be the reason a request
  // fails. If Redis is down or slow the read is a miss and the answer is
  // computed (OPS-01). A cached value that is not valid JSON is also a miss.
  let cached = null;
  try {
    cached = await cacheConnection.get(cacheKey);
  } catch (err) {
    logger.warn('ai.cache unavailable, computing without it', { cacheKey, error: err.message });
  }
  if (cached) {
    try {
      const value = JSON.parse(cached);
      logger.info('ai.cache', { cacheKey, hit: true });
      return value;
    } catch {
      logger.warn('ai.cache entry unreadable, recomputing', { cacheKey });
    }
  }

  const result = await computeFn();
  try {
    await cacheConnection.set(cacheKey, JSON.stringify(result), 'EX', ttlSeconds);
  } catch (err) {
    logger.warn('ai.cache write failed, result not cached', { cacheKey, error: err.message });
  }
  logger.info('ai.cache', { cacheKey, hit: false });
  return result;
}

async function invalidate(rawKey) {
  try {
    await cacheConnection.del(namespaced(rawKey));
  } catch (err) {
    logger.warn('ai.cache invalidate failed', { error: err.message });
  }
}

module.exports = { withCache, invalidate };

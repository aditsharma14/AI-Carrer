const env = require('../../../config/env');
const { AiProviderError } = require('./errors');
const { getClient, AiServiceError } = require('../../serviceClient');

// Embeddings computed by the Python AI service (EMBEDDING_PROVIDER=aiservice): Node sends TEXT, the service returns vectors.
// There is no fallback by design: vectors from two different models must never be mixed in one index, so a failure is an
// error (like every other embedding provider), and the circuit breaker keeps a down service from stalling every request.
// The service reports which model produced the vectors; if that is not the model this deployment is configured for, the
// call fails rather than storing vectors under the wrong model name.
const MAX_BATCH = 64; // the contract's limit
const MAX_TEXT_CHARS = 20_000; // the contract's limit; the model reads about 256 tokens anyway
const MAX_BATCH_CHARS = 200_000;

/**
 * @param {any} texts
 */
function batches(texts) {
  const out = [];
  let current = [];
  let chars = 0;
  for (const text of texts) {
    if (current.length === MAX_BATCH || chars + text.length > MAX_BATCH_CHARS) {
      out.push(current);
      current = [];
      chars = 0;
    }
    current.push(text);
    chars += text.length;
  }
  if (current.length) out.push(current);
  return out;
}

/**
 * @param {any[]} texts
 * @param {{ inputType?: any }} param1
 */
async function embedMany(texts, { inputType } = {}) {
  const clipped = texts.map((/** @type {any} */ t) => String(t).slice(0, MAX_TEXT_CHARS));
  const vectors = [];
  for (const batch of batches(clipped)) {
    let result;
    try {
      result = await getClient().invoke('embed.texts', { texts: batch, ...(inputType ? { inputType } : {}) });
    } catch (err) {
      if (!(err instanceof AiServiceError)) throw err;
      throw new AiProviderError(`AI service embeddings failed: ${err.reason}`, { code: err.reason === 'timeout' ? 'timeout' : 'unreachable' });
    }
    if (result.model !== env.ai.embeddingModel || result.vectors.length !== batch.length) {
      throw new AiProviderError('AI service embeddings answered with a different model or count than configured', { code: 'bad_output', details: `got ${result.model}, expected ${env.ai.embeddingModel}` });
    }
    vectors.push(...result.vectors);
  }
  return vectors;
}

/**
 * @param {any} text
 * @param {{} | undefined} options
 */
async function embed(text, options) {
  const [vector] = await embedMany([text], options);
  return vector;
}

module.exports = { embed, embedMany, batches };

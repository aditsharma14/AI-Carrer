const env = require('../../config/env');

// The identity of the embedding model currently in use. Stored with every vector and used
// as a filter on every query, so vectors from different models are never compared. Read at
// call time, not at load, so a configuration change (or a test) takes effect at once.
function currentEmbeddingModel() {
  return `${env.ai.embeddingProvider}/${env.ai.embeddingModel}`;
}

module.exports = { currentEmbeddingModel };

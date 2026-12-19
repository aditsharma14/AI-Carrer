// Semantic cache (task 4): a question close enough in meaning to a cached one reuses its answer.
// Keyed per scope (tenant, prompt version): a hit NEVER crosses scopes. In-process and bounded; the
// embedder is injected (production: aiClient.embed). With the stub embedder similarity is
// meaningless, so threshold 1 (identical vectors only) is the safe default.
const { cosine } = require('../rag/vectorCodec');

/**
 * @param {{ embed: any, threshold?: any, maxPerScope?: any }} param0
 */
function createSemanticCache({ embed, threshold = 0.95, maxPerScope = 200 }) {
  const scopes = new Map();
  const stats = { lookups: 0, hits: 0 };
  return {
    /**
     * @param {string} scope
     * @param {any} text
     */
    async get(scope, text) {
      stats.lookups += 1;
      const v = await embed(text);
      let best = null;
      for (const e of scopes.get(scope) || []) {
        const s = cosine(v, e.vector);
        if (s >= threshold && (!best || s > best.s)) best = { s, e };
      }
      if (best) { stats.hits += 1; return { hit: true, value: best.e.value, similarity: best.s }; }
      return { hit: false, vector: v };
    },
    /**
     * @param {string} scope
     * @param {any} text
     * @param {any} value
     * @param {any} vector
     */
    async set(scope, text, value, vector) {
      const list = scopes.get(scope) || [];
      list.push({ vector: vector || (await embed(text)), value });
      if (list.length > maxPerScope) list.shift();
      scopes.set(scope, list);
    },
    hitRate: () => (stats.lookups === 0 ? 0 : stats.hits / stats.lookups),
    stats: () => ({ ...stats }),
  };
}

module.exports = { createSemanticCache };

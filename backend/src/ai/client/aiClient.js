// THE chokepoint. No module service, controller, or repository is allowed to
// import a provider directly — they all call complete()/embed() here. This
// is the one place cost logging, output validation, and provider-swapping live.
//
// `mock` is only consumed by the stub provider (see stubProvider.js) — a real
// provider implementation ignores it and builds an actual API call from
// `messages` instead. Every AI service passes both so it works under either.
const env = require('../../config/env');
const logger = require('../../config/logger');
const { getEmbeddingProvider } = require('./providers');
const { AiProviderError } = require('./providers/errors');
const metrics = require('../../lib/metrics');
const { CircuitOpenError } = require('../../lib/resilience');

const { AiOutputError, getStats, resetStats, stats } = require('./aiStats');
const { CONTENT_CODES, OUTAGE_CODES, breakerFor, getBreakerStates, providerCallFor, providerChain, resetBreakers } = require('./aiClientLocal');
const { attemptedProviders, completeViaService, invokeChainCapability, recordServiceExhausted, recordServiceSuccess } = require('./aiClientService');

/**
 * @param {{ promptVersion: any, messages: any, mock?: any, tools?: any, agent?: any, usage: any, turn: any, prior: any, skipService?: any }} param0
 */
async function complete({ promptVersion, messages, mock, tools = [], agent = false, usage, turn, prior, skipService = false }) {
  const chain = providerChain();
  let lastError = null;
  const skip = new Set();
  const attempts = new Map(); // provider -> attempts made for THIS request, by the service or by Node
  const bump = (/** @type {string} */ name) => attempts.set(name, (attempts.get(name) || 0) + 1);

  const spent = (/** @type {{ tried: never[]; assumed: any; served: boolean; error?: undefined; output?: undefined; } | { served: boolean; tried: any; assumed: never[]; error: unknown; output?: undefined; } | { served: boolean; output: any; tried?: undefined; assumed?: undefined; error?: undefined; }} */ p) => {
    (p.tried || []).forEach((/** @type {any} */ name) => {
      skip.add(name);
      bump(name);
    });
    (p.assumed || []).forEach(bump);
  };
  if (prior) spent(prior);
  const coach = env.aiService.flags.coach && turn?.kind === 'careerCoach';
  if (!skipService && (env.aiService.flags.llm || coach)) {
    const viaService = await completeViaService({ promptVersion, messages, tools, agent, usage, turn }, chain);
    if (viaService.served) return viaService.output;
    spent(viaService);
    lastError = viaService.error || null;
  }

  let breakerOpen = false;
  for (const [index, name] of chain.entries()) {
    if (skip.has(name)) continue; // the service already tried it, with the same prompt
    if ((attempts.get(name) || 0) >= env.ai.maxAttemptsPerProvider) {
      stats.breakerSkips += 1;
      continue; // the cap: one request never makes more than this many attempts at one provider
    }
    bump(name);
    try {
      const output = await providerCallFor(name)({ promptVersion, messages, mock, tools, agent, usage });
      if (index > 0) {
        stats.fallbacks += 1;
        metrics.observeFallback();
        logger.warn('ai.fallback', { served: name, primary: chain[0], promptVersion });
      }
      return output;
    } catch (err) {
      lastError = err;
      if (err instanceof CircuitOpenError) {
        stats.breakerSkips += 1;
        breakerOpen = true;
        continue;
      }
      const outage = OUTAGE_CODES.has(/** @type {any} */ (err).code);
      // An output-validation failure (AiOutputError) is also a content failure.
      const content = CONTENT_CODES.has(/** @type {any} */ (err).code) || err instanceof AiOutputError;
      if (!outage && !content) throw err;

      logger.warn('ai.provider_failed', {
        provider: name,
        code: /** @type {any} */ (err).code || /** @type {any} */ (err).name,
        promptVersion,
        willTryNext: index < chain.length - 1,
      });
    }
  }

  if (breakerOpen && chain.every((name) => breakerFor(name).snapshot().state === 'open')) {
    throw new AiProviderError(`All AI providers are unavailable (${chain.join(', ')}); circuit breakers are open`, {
      code: 'unavailable',
    });
  }
  if (lastError) throw lastError;
  // Every provider's breaker was open: fail immediately instead of waiting.
  throw new AiProviderError(`All AI providers are unavailable (${chain.join(', ')}); circuit breakers are open`, {
    code: 'unavailable',
  });
}

// inputType: 'query' | 'document' — a hint for retrieval-tuned embedding
// models; the stub ignores it.
/**
 * @param {any} text
 * @param {{ inputType?: any }} param1
 */
async function embed(text, { inputType } = {}) {
  const provider = getEmbeddingProvider(env.ai.embeddingProvider);
  const start = Date.now();

  let vector;
  try {
    vector = await provider.embed(text, { inputType });
  } catch (err) {
    metrics.observeEmbedding({ provider: env.ai.embeddingProvider, inputType, outcome: 'error' });
    throw err;
  }
  metrics.observeEmbedding({ provider: env.ai.embeddingProvider, inputType, outcome: 'success' });

  logger.info('ai.embed', { provider: env.ai.embeddingProvider, count: 1, latencyMs: Date.now() - start });
  return vector;
}

/**
 * @param {string | any[]} texts
 * @param {{ inputType?: any }} param1
 */
async function embedMany(texts, { inputType } = {}) {
  if (texts.length === 0) return [];
  const provider = getEmbeddingProvider(env.ai.embeddingProvider);
  const start = Date.now();

  let vectors;
  try {
    vectors = await provider.embedMany(texts, { inputType });
  } catch (err) {
    metrics.observeEmbedding({ provider: env.ai.embeddingProvider, inputType, outcome: 'error', texts: texts.length });
    throw err;
  }
  metrics.observeEmbedding({ provider: env.ai.embeddingProvider, inputType, outcome: 'success', texts: texts.length });

  logger.info('ai.embed', { provider: env.ai.embeddingProvider, count: texts.length, latencyMs: Date.now() - start });
  return vectors;
}

module.exports = { complete, embed, embedMany, AiOutputError, getStats, resetStats, getBreakerStates, resetBreakers, providerChain, invokeChainCapability, attemptedProviders, recordServiceSuccess, recordServiceExhausted };

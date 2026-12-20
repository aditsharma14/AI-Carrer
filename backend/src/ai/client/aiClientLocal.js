const env = require('../../config/env');
const logger = require('../../config/logger');
const { getProvider } = require('./providers');
const { getSchema, isStructured } = require('../schemas');
const { CircuitBreaker } = require('./circuitBreaker');
const ledger = require('./ledger');
const { estimateCostUsd } = require('./pricing');
const metrics = require('../../lib/metrics');
const { resilient, TimeoutError } = require('../../lib/resilience');

const { stats, validate } = require('./aiStats');

// ---------------------------------------------------------------- fallback
// AI_PROVIDER is tried first; AI_FALLBACK_PROVIDERS (comma separated) are tried
// in order when it fails. Each provider has its own circuit breaker.
//
// Embeddings are deliberately NOT part of this: vectors from different models
// live in different spaces, so falling back mid-way would silently mix them and
// corrupt every similarity score. An embedding failure is an error, on purpose.
const breakers = new Map();
const providerCalls = new Map();
/**
 * @param {string} name
 */
function breakerFor(name) {
  if (!breakers.has(name)) {
    breakers.set(name, new CircuitBreaker({ threshold: env.ai.breakerThreshold, cooldownMs: env.ai.breakerCooldownMs }));
  }
  return breakers.get(name);
}
/**
 * @param {string} name
 */
function providerCallFor(name) {
  if (!providerCalls.has(name)) {
    providerCalls.set(name, resilient((/** @type {{} | undefined} */ options) => completeWith(name, options), {
      timeoutMs: env.ai.timeoutMs,
      retries: 0,
      baseMs: 100,
      maxMs: 1000,
      breaker: breakerFor(name),
      bulkhead: 8,
      shouldRetry: (/** @type {{ code: string; }} */ err) => OUTAGE_CODES.has(err?.code) || err instanceof TimeoutError,
      isFailure: (/** @type {{ code: string; }} */ err) => OUTAGE_CODES.has(err?.code) || err instanceof TimeoutError,
    }));
  }
  return providerCalls.get(name);
}
const getBreakerStates = () => Object.fromEntries([...breakers].map(([name, b]) => [name, b.snapshot()]));
const resetBreakers = () => {
  breakers.clear();
  providerCalls.clear();
};

// The provider was unreachable or refused us: counts toward opening the breaker.
const OUTAGE_CODES = new Set(['unreachable', 'timeout', 'rate_limited', 'http_error', 'auth', 'ETIMEDOUT']);
// The provider answered but not usefully: try the next provider, but the
// provider itself is healthy. Anything else (for example bad_prompt, our own
// bug) is not retried elsewhere, since another provider would fail the same way.
const CONTENT_CODES = new Set(['bad_output', 'max_tokens', 'model_missing']);

function providerChain() {
  return [env.ai.provider, ...env.ai.fallbackProviders.filter((name) => name !== env.ai.provider)];
}

// The caller's result from a provider's content: validated against the prompt's Zod schema (the authority, for every provider
// and for the Python service alike), and for agents wrapped in the { reply, toolCall } envelope.
/**
 * @param {any} promptVersion
 * @param {{ reply: any; toolCall: any; toolCalls: any; }} content
 * @param {any} agent
 */
function shapeOutput(promptVersion, content, agent) {
  if (!agent) return validate(promptVersion, content);
  // Agent envelope: a tool call has no reply to validate yet.
  const { reply, toolCall, toolCalls } = content;
  if (toolCalls?.length) return { reply: null, toolCall: toolCalls[0], toolCalls };
  return toolCall ? { reply: null, toolCall } : { reply: validate(promptVersion, reply), toolCall: null };
}

// One attempt against one named provider, including output validation.
/**
 * @param {string} name
 * @param {{ promptVersion?: any, messages?: any, mock?: any, tools?: any, agent?: any, usage?: any, signal?: any }} param1
 */
async function completeWith(name, { promptVersion, messages, mock, tools, agent, usage, signal } = {}) {
  const provider = getProvider(name);
  const start = Date.now();

  let result;
  try {
    result = await provider.complete({
      promptVersion,
      messages,
      mock,
      tools,
      agent,
      schema: getSchema(promptVersion),
      structured: isStructured(promptVersion),
      signal,
    });
  } catch (err) {
    stats.calls += 1;
    stats.errors += 1;
    if (/** @type {any} */ (err).code === 'bad_output') stats.outputErrors += 1;
    metrics.observeAiCall({ provider: name, outcome: 'error', latencyMs: Date.now() - start });
    ledger.record({ provider: name, model: name === 'stub' ? undefined : env.ai.modelFor(name), outcome: 'error', latencyMs: Date.now() - start, promptVersion });
    throw err;
  }

  stats.calls += 1;
  stats.tokensIn += result.tokensIn || 0;
  stats.tokensOut += result.tokensOut || 0;
  stats.latenciesMs.push(Date.now() - start);
  if (result.attempts > 1) stats.repaired += 1;

  ledger.record({ provider: name, model: name === 'stub' ? undefined : env.ai.modelFor(name), outcome: 'success', tokensIn: result.tokensIn, tokensOut: result.tokensOut, latencyMs: Date.now() - start, promptVersion });
  logger.info('ai.complete', {
    provider: name,
    model: name === 'stub' ? undefined : env.ai.modelFor(name),
    promptVersion,
    tokensIn: result.tokensIn,
    tokensOut: result.tokensOut,
    costUsd: estimateCostUsd(name, result.tokensIn, result.tokensOut) ?? undefined,
    latencyMs: Date.now() - start,
  });

  try {
    const output = shapeOutput(promptVersion, result.content, agent);
    metrics.observeAiCall({
      provider: name, outcome: 'success', latencyMs: Date.now() - start,
      tokensIn: result.tokensIn, tokensOut: result.tokensOut,
    });
    // Provenance for the caller that asked (the agent runtime records it per step, AI-02): which
    // provider and model actually answered (after any fallback), and what it cost in tokens.
    if (usage) {
      Object.assign(usage, {
        provider: name,
        model: name === 'stub' ? undefined : env.ai.modelFor(name),
        tokensIn: result.tokensIn || 0,
        tokensOut: result.tokensOut || 0,
        latencyMs: Date.now() - start,
      });
    }
    return output;
  } catch (err) {
    stats.errors += 1;
    stats.outputErrors += 1;
    // The call itself worked and was billed; only its output was unusable.
    metrics.observeAiCall({
      provider: name, outcome: 'invalid_output', latencyMs: Date.now() - start,
      tokensIn: result.tokensIn, tokensOut: result.tokensOut,
    });
    throw err;
  }
}

module.exports = { CONTENT_CODES, OUTAGE_CODES, breakerFor, breakers, getBreakerStates, providerCallFor, providerChain, resetBreakers, shapeOutput };

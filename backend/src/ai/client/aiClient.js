const env = require('../../config/env');
const logger = require('../../config/logger');
const { getProvider, getEmbeddingProvider } = require('./providers');
const { getSchema, isStructured } = require('../schemas');
const { CircuitBreaker } = require('./circuitBreaker');
const { AiProviderError } = require('./providers/errors');
const ledger = require('./ledger');
const { estimateCostUsd } = require('./pricing');
const metrics = require('../../lib/metrics');
const { getClient, AiServiceError } = require('../serviceClient');
const { serviceChain, buildRequest, buildCoachRequest } = require('./llmWire');
const { resilient, TimeoutError, CircuitOpenError } = require('../../lib/resilience');

// THE chokepoint. No module service, controller, or repository is allowed to
// import a provider directly — they all call complete()/embed() here. This
// is the one place cost logging, output validation, and provider-swapping live.
//
// `mock` is only consumed by the stub provider (see stubProvider.js) — a real
// provider implementation ignores it and builds an actual API call from
// `messages` instead. Every AI service passes both so it works under either.

class AiOutputError extends Error {
  /**
   * @param {any} promptVersion
   * @param {any} issues
   */
  constructor(promptVersion, issues) {
    super(`AI output for ${promptVersion} did not match its schema`);
    this.name = 'AiOutputError';
    this.issues = issues;
  }
}

// In-process usage counters. Not a metrics system (that is Phase 3
// observability) — just enough for the evaluation suite and local debugging to
// answer "how many calls, how many tokens, how often did the repair retry
// fire, how often did output fail validation" for a run.
function freshStats() {
  return { calls: 0, errors: 0, outputErrors: 0, repaired: 0, fallbacks: 0, breakerSkips: 0, tokensIn: 0, tokensOut: 0, latenciesMs: [] };
}
let stats = freshStats();
const getStats = () => ({ ...stats, latenciesMs: [...stats.latenciesMs] });
const resetStats = () => {
  stats = freshStats();
};

// Validates against the promptVersion's contract (ai/schemas.js) for EVERY
// provider — including the stub, so a mock that drifts from what a real
// model is constrained to return fails loudly in tests.
/**
 * @param {string | number} promptVersion
 * @param {any} value
 */
function validate(promptVersion, value) {
  const result = getSchema(promptVersion).safeParse(value);
  if (!result.success) throw new AiOutputError(promptVersion, result.error.issues.slice(0, 5));
  return result.data;
}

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
 * @param {{ promptVersion: any, messages: any, mock?: any, tools: any, agent: any, usage: any, signal: any }} param1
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
    if (err.code === 'bad_output') stats.outputErrors += 1;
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

// ------------------------------------------------------------ the Python AI service (ADR 0013, group 2a)
// With AI_SERVICE_LLM on, the leading real providers of the chain (Groq, Hugging Face, Ollama; never the stub, which needs a
// JavaScript mock()) are tried by the service, which holds the provider keys, the breakers and the repair retry. Anything it cannot
// serve is finished here by the JavaScript chain below: the whole chain when the service itself failed, or the rest of it (skipping
// the providers the service already tried) when the service answered but every provider failed. The Node breakers therefore see
// only the calls Node made itself.

// Call one provider-backed capability of the service. Resolves to { res } when the service answered (res.ok may still be false), or
// to { prior } when it could not serve: the providers it may already have asked, for the per-request attempt cap.
/**
 * @param {string} capability
 * @param {{ chain: any; tools?: any; earlierSummary?: any; toolResult?: any; retrievedContext?: any; history?: any; message: string; } | { agent?: boolean | undefined; tools?: { parameters?: any; description?: any; name: any; }[] | undefined; structured?: boolean | undefined; schema?: import("zod/v4/core").ZodStandardJSONSchemaPayload<any> | undefined; promptVersion: any; messages: any; chain: any; }} request
 * @param {string | any[]} real
 */
async function invokeChainCapability(capability, request, real) {
  try {
    // A chain waits on providers one after another, so the budget is the per-provider timeout times the chain, plus a margin.
    return { res: await getClient().invoke(capability, request, { timeoutMs: env.ai.timeoutMs * real.length + 15000 }) };
  } catch (err) {
    if (!(err instanceof AiServiceError)) throw err;
    logger.warn('ai_service_degraded', { capability, reason: err.reason, status: err.status });
    metrics.observeAiServiceDegraded({ capability, reason: err.reason, mode: 'fallback' });
    // The service is down or unusable. If it failed AFTER reaching the providers (a timeout, a bad answer) we cannot know which it
    // asked, so each counts as one attempt against the cap. A refusal before any provider was asked (not configured, a breaker, an
    // oversize or invalid request) made none.
    const reached = ['timeout', 'unreachable', 'bad_response', 'unauthorized'].includes(err.reason);
    return { prior: { tried: [], assumed: reached ? real : [] } };
  }
}

const attemptedProviders = (/** @type {{ tried: any[]; }} */ res) => res.tried.filter((/** @type {{ outcome: string; }} */ t) => t.outcome !== 'breaker_open').map((/** @type {{ provider: any; }} */ t) => t.provider);

// The service answered ok: book the call like a local one (stats, metrics, usage, fallback accounting).
/**
 * @param {{ tokensIn: any; tokensOut: any; attempts: number; provider: any; model: any; }} res
 * @param {{ promptVersion: any, chain: string[], usage: any, started: number }} param1
 */
function recordServiceSuccess(res, { promptVersion, chain, usage, started }) {
  stats.calls += 1;
  stats.tokensIn += res.tokensIn || 0;
  stats.tokensOut += res.tokensOut || 0;
  stats.latenciesMs.push(Date.now() - started);
  if (res.attempts > 1) stats.repaired += 1;
  logger.info('ai.complete', { provider: res.provider, model: res.model, promptVersion, tokensIn: res.tokensIn, tokensOut: res.tokensOut, latencyMs: Date.now() - started, via: 'aiservice' });
  metrics.observeAiCall({ provider: res.provider, outcome: 'success', latencyMs: Date.now() - started, tokensIn: res.tokensIn, tokensOut: res.tokensOut });
  if (usage) Object.assign(usage, { provider: res.provider, model: res.model, tokensIn: res.tokensIn || 0, tokensOut: res.tokensOut || 0, latencyMs: Date.now() - started });
  if (res.provider !== chain[0]) {
    stats.fallbacks += 1;
    metrics.observeFallback();
    logger.warn('ai.fallback', { served: res.provider, primary: chain[0], promptVersion });
  }
}

// The service could answer but not usefully (every provider failed): count what it spent.
/**
 * @param {string} capability
 * @param {string | any[]} attempted
 */
function recordServiceExhausted(capability, attempted) {
  stats.calls += attempted.length;
  stats.errors += attempted.length;
  metrics.observeAiServiceDegraded({ capability, reason: 'providers_exhausted', mode: 'fallback' });
}

/**
 * @param {string[]} chain
 */
async function completeViaService({ promptVersion, messages, tools, agent, usage, turn }, chain) {
  const real = serviceChain(chain);
  if (!real.length) return { served: false, tried: [], assumed: [] };
  const coach = env.aiService.flags.coach && turn?.kind === 'careerCoach';
  const capability = coach ? 'coach.complete' : 'llm.complete';
  const request = coach ? buildCoachRequest(turn, tools, real) : buildRequest({ promptVersion, messages, tools, agent }, real);

  const started = Date.now();
  const call = await invokeChainCapability(capability, request, real);
  if (call.prior) return { served: false, ...call.prior };
  const res = call.res;

  const attempted = attemptedProviders(res);
  if (!res.ok) {
    if (res.terminal) {
      stats.calls += attempted.length;
      stats.errors += attempted.length;
      throw new AiProviderError(res.error.message, { code: res.error.code }); // our own bug: another provider would fail the same way
    }
    recordServiceExhausted(capability, attempted);
    return { served: false, tried: attempted, assumed: [], error: new AiProviderError(res.error.message, { code: res.error.code }) };
  }

  let output;
  try {
    output = shapeOutput(promptVersion, res.content, agent);
  } catch (err) {
    // The service's JSON Schema check passed but Zod refused it: unusable output from that provider, so continue without it.
    stats.errors += 1;
    stats.outputErrors += 1;
    logger.warn('ai.provider_failed', { provider: res.provider, code: err.code || err.name, promptVersion, willTryNext: true });
    return { served: false, tried: attempted, assumed: [], error: err };
  }
  recordServiceSuccess(res, { promptVersion, chain, usage, started });
  return { served: true, output };
}

// tools: [{ name, description, parameters }] — only passed by the agent runtime (ai/runtime).
// agent: true makes the provider return { reply, toolCall }.
// usage: an optional object the caller passes in; it is filled with the serving provider, model,
// tokens and latency of the call that succeeded.
// turn: the structured input of an agent turn (the career coach), so the service can build the prompt itself.
// prior: what an earlier service call already spent ({ tried, assumed } provider names); skipService: do not route through the service.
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
      const outage = OUTAGE_CODES.has(err.code);
      // An output-validation failure (AiOutputError) is also a content failure.
      const content = CONTENT_CODES.has(err.code) || err instanceof AiOutputError;
      if (!outage && !content) throw err;

      logger.warn('ai.provider_failed', {
        provider: name,
        code: err.code || err.name,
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
 * @param {{ inputType: any }} param1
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
 * @param {{ inputType: any }} param1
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

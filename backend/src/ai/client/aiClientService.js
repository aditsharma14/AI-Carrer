const env = require('../../config/env');
const logger = require('../../config/logger');
const { AiProviderError } = require('./providers/errors');
const metrics = require('../../lib/metrics');
const { getClient, AiServiceError } = require('../serviceClient');
const { serviceChain, buildRequest, buildCoachRequest } = require('./llmWire');
const { stats } = require('./aiStats');
const { shapeOutput } = require('./aiClientLocal');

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
    logger.warn('ai.provider_failed', { provider: res.provider, code: /** @type {any} */ (err).code || /** @type {any} */ (err).name, promptVersion, willTryNext: true });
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

module.exports = { attemptedProviders, completeViaService, invokeChainCapability, recordServiceExhausted, recordServiceSuccess };

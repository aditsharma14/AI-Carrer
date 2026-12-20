const env = require('../../config/env');
const { toolForModel, permitted } = require('./tool');
const { summarize } = require('./redact');
const serviceClient = require('../serviceClient');
const { AiServiceError } = serviceClient;
const { serviceChain, outputJsonSchema } = require('../client/llmWire');
const { getSchema, isStructured } = require('../schemas');
const aiClient = require('../client/aiClient');
const { mintRunToken } = require('../agentCallback/runToken');

// Runs an agent's step loop in the Python AI service (ADR 0013, group 2c). What stays here, and why:
//   - the AgentRun record (the service holds no state and has no database): every step it returns is appended HERE, the pause is
//     stored HERE, the run is finished HERE
//   - the caller's role and the tool list: Node decides which tools are permitted and sends only that verdict
//   - every tool execution: the service reads through POST /internal/agent-tools/execute (agentCallback/), authenticated by a
//     short-lived token minted below, bound to this run, this tenant and this user. The service never sends a tenant or user id.
//   - approved writes: never executed by the service. It returns the pause; resumeRun executes the write under the atomic claim.
// Returns the run result, or null when the service could not serve it and the caller must run its own JavaScript loop. Nothing has
// been recorded when it returns null, so the fallback starts from the same state.

const TOKEN_HEADROOM_S = 60; // the token must outlive the longest run the budget allows

/**
 * @param {{ agent: any, def: any, run: any, options: any }} param0
 */
function eligible({ agent, def, run, options }) {
  return Boolean(
    env.aiService.flags.agent &&
      agent.pythonAgent &&
      typeof def.turn === 'function' &&
      wireInput(agent, def.turn(null)) !== null &&
      !options.complete && // a test that injects its own model keeps the JavaScript loop
      run.id &&
      serviceClient.getClient().enabled()
  );
}

const stripKnownUndefined = (/** @type {ArrayLike<any> | { [s: string]: any; }} */ obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

const isText = (/** @type {any} */ v) => typeof v === 'string';
const textList = (/** @type {any[]} */ v) => Array.isArray(v) && v.every(isText);

// What each agent sends the service: ONLY the fields its prompt reads, whatever else the caller's object carries (a candidate's email,
// ids, a whole profile). Returns null when the turn does not have the shape the contract asks for; the run then stays on the JavaScript
// loop, so a turn the service would refuse never costs a call.
/** @type {Record<string, (t: any) => any>} */
const WIRE = {
  careerCoach: (/** @type {{ message: any; history: any[]; retrievedContext: any[]; earlierSummary: any; }} */ t) => (isText(t.message)
    ? {
        message: t.message,
        ...(t.history?.length ? { history: t.history.map((/** @type {{ role: any; text: any; }} */ m) => ({ role: String(m.role), text: String(m.text ?? '') })) } : {}),
        ...(t.retrievedContext?.length ? { retrievedContext: t.retrievedContext.map((/** @type {{ text: any; }} */ c) => ({ text: String(c.text ?? '') })) } : {}),
        ...(typeof t.earlierSummary === 'string' ? { earlierSummary: t.earlierSummary } : {}),
      }
    : null),
  hiring: (/** @type {{ candidateProfile: { name: any; }; matchResult: { score: unknown; matchedSkills: any; gapSkills: any; }; }} */ t) => (isText(t.candidateProfile?.name) && Number.isFinite(t.matchResult?.score) && textList(t.matchResult?.matchedSkills) && textList(t.matchResult?.gapSkills)
    ? { candidateProfile: { name: t.candidateProfile.name }, matchResult: { score: t.matchResult.score, matchedSkills: t.matchResult.matchedSkills, gapSkills: t.matchResult.gapSkills } }
    : null),
  interview: (/** @type {{ targetRole: any; transcript: any[]; }} */ t) => (isText(t.targetRole) && Array.isArray(t.transcript) && t.transcript.every((/** @type {{ role: any; text: any; }} */ x) => isText(x?.role) && isText(x?.text))
    ? { targetRole: t.targetRole, transcript: t.transcript.map((/** @type {{ role: any; text: any; }} */ x) => ({ role: x.role, text: x.text })) }
    : null),
  learning: (/** @type {{ targetRole: any; gaps: any[]; }} */ t) => (isText(t.targetRole) && Array.isArray(t.gaps) && t.gaps.every((/** @type {{ skill: any; priority: any; }} */ g) => isText(g?.skill) && isText(g?.priority))
    ? { targetRole: t.targetRole, gaps: t.gaps.map((/** @type {{ skill: any; priority: any; }} */ g) => ({ skill: g.skill, priority: g.priority })) }
    : null),
};
WIRE.learningPlan = WIRE.learning;

// The agent's own turn, as the contract's input for it. The coach's turn has a "message"; the others carry their own fields.
/**
 * @param {{ name: string | number; }} agent
 * @param {any} turn
 */
function wireInput(agent, turn) {
  const build = /** @type {((t: any) => any) | undefined} */ (WIRE[agent.name]);
  return build && turn ? build(turn) : null;
}

/**
 * @param {{ agent: any, def: any, run: any, state: any, budget: any, options: any, chain: any[], token: string }} param0
 */
function buildRequest({ agent, def, run, state, budget, options, chain, token }) {
  const ctx = run.ctx;
  const input = wireInput(agent, def.turn(null));
  const resumed = run.usage.steps > 0 || state.results.length > 0 || state.calls.length > 0;
  return {
    agent: agent.name,
    input,
    ...(isStructured(def.promptVersion) ? { outputSchema: outputJsonSchema(def.promptVersion) } : {}),
    tools: agent.tools.map((/** @type {{ write: any; }} */ t) => ({ ...toolForModel(t), write: Boolean(t.write), permitted: Boolean(permitted(ctx.role, t)) })),
    budget: {
      maxSteps: budget.maxSteps,
      maxTotalTokens: budget.maxTotalTokens,
      maxWallMs: Math.max(0, Math.floor(budget.maxWallMs)),
      maxToolCallsPerStep: budget.maxToolCallsPerStep,
      maxToolErrors: budget.maxToolErrors,
    },
    chain,
    runId: String(run.id),
    callbackToken: token,
    ...(options.allowWrites ? { allowWrites: true } : {}),
    ...(resumed
      ? {
          resume: {
            state: { results: state.results, calls: state.calls, toolErrors: state.toolErrors, untrusted: state.untrusted },
            usage: {
              steps: run.usage.steps,
              toolCalls: run.usage.toolCalls,
              tokensIn: run.usage.tokensIn,
              tokensOut: run.usage.tokensOut,
              activeMs: Math.floor(run.usage.activeMs),
            },
            stepIndex: run.stepIndex,
          },
        }
      : {}),
  };
}

/**
 * @param {{ agent: any, run: any, state: any, budget: any, options: any, def: any, spent: any, helpers: any }} param0
 */
async function driveViaService({ agent, run, state, budget, options, def, spent, helpers }) {
  if (!eligible({ agent, def, run, options })) return null;
  const { finish, recordStep, safely, store, metrics, logger } = helpers;
  const ctx = run.ctx;
  const chain = serviceChain(aiClient.providerChain());
  if (!chain.length) return null;

  const remainingMs = budget.maxWallMs - spent();
  if (remainingMs <= 0) return null; // the JavaScript loop ends it with max_time and the right accounting

  let res;
  try {
    const token = mintRunToken({ runId: run.id, orgId: ctx.orgId, userId: ctx.userId, agent: agent.name, bindings: agent.serviceBindings ? ctx.bindings : undefined, ttlSeconds: remainingMs / 1000 + TOKEN_HEADROOM_S });
    const request = buildRequest({ agent, def, run, state, budget, options, chain, token });
    res = await serviceClient.getClient().invoke('agent.run', request, { timeoutMs: remainingMs + 15000 });
  } catch (err) {
    if (!(err instanceof AiServiceError)) throw err;
    logger.warn('ai_service_degraded', { capability: 'agent.run', reason: err.reason, runId: run.id, agent: agent.name });
    metrics.observeAiServiceDegraded({ capability: 'agent.run', reason: err.reason, mode: 'fallback' });
    return null;
  }
  if (!res.ok) {
    logger.warn('ai_service_degraded', { capability: 'agent.run', reason: res.error?.code || 'unavailable', runId: run.id, agent: agent.name });
    metrics.observeAiServiceDegraded({ capability: 'agent.run', reason: res.error?.code || 'unavailable', mode: 'fallback' });
    return null;
  }

  // The reply is checked against the prompt's Zod schema here, before anything is recorded: the schema is the authority for every provider
  // (aiClient.shapeOutput does the same for the JavaScript loop). A reply that does not pass leaves the run to the JavaScript loop, from
  // the same starting state, as for any run the service could not serve.
  let reply = res.reply;
  if (res.status === 'completed') {
    const checked = getSchema(def.promptVersion).safeParse(res.reply);
    if (!checked.success) {
      logger.warn('ai_service_degraded', { capability: 'agent.run', reason: 'bad_output', runId: run.id, agent: agent.name });
      metrics.observeAiServiceDegraded({ capability: 'agent.run', reason: 'bad_output', mode: 'fallback' });
      return null;
    }
    reply = checked.data;
  }

  // The service served it: record what it did, exactly as the JavaScript loop would have.
  for (const raw of res.steps) {
    const { index, ...step } = raw; // Node numbers the steps of the stored run
    await recordStep(run, options, stripKnownUndefined(step));
    if (step.type === 'tool' && step.outcome !== 'awaiting_approval') {
      metrics.observeAgentTool({ agent: agent.name, tool: step.tool, outcome: step.outcome === 'ok' ? 'ok' : step.errorCode || 'error' });
    }
  }
  Object.assign(run.usage, { steps: res.usage.steps, toolCalls: res.usage.toolCalls, tokensIn: res.usage.tokensIn, tokensOut: res.usage.tokensOut });
  state.results = res.state.results;
  state.calls = res.state.calls;
  state.toolErrors = res.state.toolErrors;
  state.untrusted = res.state.untrusted;

  if (res.status === 'completed') return finish('completed', res.reason ?? 'answered', reply);
  if (res.status === 'budget_exceeded') return finish('budget_exceeded', res.reason); // Node computes the deterministic fallback reply from the state
  // awaiting_approval: the service never writes. Describe the action, store the pause and stop.
  const tool = agent.tools.find((/** @type {{ name: any; }} */ t) => t.name === res.pending.tool);
  const pause = { tool: res.pending.tool, args: res.pending.args, description: tool ? tool.describe(res.pending.args) : summarize(res.pending.args, 200), state };
  run.usage.activeMs = spent();
  await safely(() => store.setAwaiting(ctx.orgId, run.id, { pending: pause, usage: run.usage }));
  metrics.observeAgentRun({ agent: agent.name, status: 'awaiting_approval', reason: 'approval_needed', steps: run.usage.steps });
  return {
    runId: run.id,
    usage: { ...run.usage },
    status: 'awaiting_approval',
    reason: 'approval_needed',
    reply: null,
    degraded: false,
    pending: { tool: pause.tool, description: pause.description, args: pause.args },
  };
}

module.exports = { driveViaService };

const aiClient = require('../client/aiClient');
const env = require('../../config/env');
const logger = require('../../config/logger');
const metrics = require('../../lib/metrics');
const { toolForModel, executeTool, permitted } = require('./tool');
const { redactSecrets, summarize } = require('./redact');
const { driveViaService } = require('./serviceDriver');

// The agent runtime (AGT-01): ONE budgeted step loop that every agent runs through, replacing the
// loop each agent used to copy. An agent is data:
//
//   { name, tools: [defineTool(...)], resumable?,
//     build(input, ctx) -> { promptVersion, buildMessages(toolResults), fallback(toolResults) } }
//
// A run is a sequence of STEPS. Each step is one model call; the model either answers (the run is
// done) or asks for tools, which the runtime runs and folds into the next prompt as data.
//
// WHAT THE RUNTIME GUARANTEES
//   - Budgets (config/env.js `agents`): max steps, max total tokens, max wall time (active time; an
//     approval wait does not count), max tool calls per step. Exceeding one ends the run with
//     status 'budget_exceeded' and a typed reason, never an exception, and the caller still gets
//     an answer: the agent's own deterministic fallback (`fallback`), marked `degraded`.
//   - A tool runs only if the caller's role holds its permission, and its handler gets a context the
//     server built (tenant, user, server-side bindings). Nothing in the model's arguments can
//     change whose data is read.
//   - A tool failure (bad arguments, handler error, timeout, a wrong-shaped result) goes back to the
//     model as a structured error with a short code, never a stack trace, after a bounded number of
//     retries; a tool that keeps failing is withdrawn for the rest of the run.
//   - Tool OUTPUT is untrusted: every string goes through the injection scanner, and the prompts wrap
//     it as a data block. If any output was flagged, the run refuses every write tool.
//   - A WRITE tool never runs on the model's say-so: the run pauses as 'awaiting_approval' with a
//     description of the action, and continues only when its owner decides (resumeRun).
//   - Every step is written to the AgentRun as it happens (model, provider, prompt version, tokens,
//     latency, redacted tool calls and result summaries).
const MAX_FALLBACK_CHARS = 400;

const withDeadline = (/** @type {any} */ promise, /** @type {number | undefined} */ ms) => {
  /**
   * @type {string | number | NodeJS.Timeout | undefined}
   */
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('time budget'), { code: 'run_time_budget' })), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
};

/**
 * @param {any[]} results
 */
function foldResults(results) {
  if (results.length === 0) return null;
  const view = (/** @type {{ ok: any; tool: any; data: any; error: any; }} */ r) => (r.ok ? { tool: r.tool, result: r.data } : { tool: r.tool, error: r.error });
  if (results.length === 1) return results[0].ok ? results[0].data : { error: results[0].error };
  return results.map(view);
}

/**
 * @param {{ role: any; orgId: any; userId: any; }} ctx
 */
async function resolveRole(ctx) {
  if (ctx.role) return ctx.role;
  const membershipRepository = require('../../modules/identity/membership.repository');
  const membership = await membershipRepository.findByOrgAndUser(ctx.orgId, ctx.userId);
  return membership && membership.status === 'active' ? membership.role : null;
}

const newState = () => ({ results: [], calls: [], toolErrors: {}, untrusted: false });

function budgetFor(overrides = {}) {
  return { ...env.agents, ...overrides };
}

/**
 * @param {{ id: any; usage: any; }} run
 * @param {{ status: any; reason: any; reply: any; degraded: boolean; pending?: { tool: any; description: any; args: any; }; }} extra
 */
function result(run, extra) {
  return { runId: run.id, usage: { ...run.usage }, ...extra };
}

// Starts a run.
//   agent    the agent definition above
//   input    whatever agent.build needs; kept in the AgentRun only for an agent with `resumable`
//   ctx      { orgId, userId, role?, bindings? } built by trusted code; role is looked up if absent
//   options  { budget, complete, store, allowWrites }  (complete and store are injectable for tests)
/**
 * @param {{ agent: any, input: any, ctx: any, options?: any }} param0
 */
async function runAgent({ agent, input, ctx, options = {} }) {
  const store = options.store || require('../../modules/agentRuns/agentRun.repository');
  const budget = budgetFor(options.budget);
  const role = await resolveRole(ctx);
  const fullCtx = { ...ctx, role, bindings: agent.bindingsFrom ? agent.bindingsFrom(input) : ctx.bindings };

  const record = await safely(() =>
    store.create(ctx.orgId, {
      userId: ctx.userId,
      agent: agent.name,
      status: 'running',
      budget,
      usage: { steps: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, activeMs: 0 },
      input: agent.resumable ? redactSecrets(input) : null,
      startedAt: new Date(),
    })
  );
  const run = { id: record ? record.id : null, usage: { steps: 0, toolCalls: 0, tokensIn: 0, tokensOut: 0, activeMs: 0 }, stepIndex: 0, ctx: fullCtx };
  return drive({ agent, input, run, state: newState(), budget, options: { ...options, store } });
}

// Continues a run that was awaiting approval. `run` is the stored AgentRun as it was while paused
// (store.claimAwaiting returned it and already flipped it to 'running').
/**
 * @param {{ agent: any, run: any, decision: any, ctx: any, options?: any }} param0
 */
async function resumeRun({ agent, run: stored, decision, ctx, options = {} }) {
  const store = options.store || require('../../modules/agentRuns/agentRun.repository');
  const budget = { ...stored.budget, ...(options.budget || {}) };
  const role = await resolveRole(ctx);
  const fullCtx = { ...ctx, role, bindings: agent.bindingsFrom ? agent.bindingsFrom(stored.input) : ctx.bindings };
  const run = { id: String(stored._id), usage: { ...stored.usage }, stepIndex: stored.steps.length, ctx: fullCtx };
  const state = stored.pending.state;
  const pending = stored.pending;
  const tool = agent.tools.find((/** @type {{ name: any; }} */ t) => t.name === pending.tool);
  const opts = { ...options, store, allowWrites: true };

  await recordStep(run, opts, { type: 'approval', tool: pending.tool, decision, by: String(ctx.userId), at: new Date() });

  let outcome;
  if (decision === 'approve' && tool && permitted(role, tool)) {
    outcome = await executeTool(tool, pending.args, fullCtx, { timeoutMs: budget.toolTimeoutMs, retries: budget.toolRetries });
    await recordStep(run, opts, { type: 'tool', ...outcome.trace, write: true });
    metrics.observeAgentTool({ agent: agent.name, tool: pending.tool, outcome: outcome.ok ? 'ok' : outcome.error.code });
    run.usage.toolCalls += 1;
  } else if (decision === 'approve') {
    outcome = { ok: false, error: { code: 'not_permitted', message: 'The role no longer holds the permission this tool needs.' } };
  } else {
    outcome = { ok: false, error: { code: 'rejected_by_user', message: 'The user declined this action. Do not retry it; continue without it.' } };
  }
  state.results.push(outcome.ok ? { tool: pending.tool, ok: true, data: outcome.data } : { tool: pending.tool, ok: false, error: outcome.error });
  return drive({ agent, input: stored.input, run, state, budget, options: opts });
}

/**
 * @param {{ agent: any, input: any, run: { id: any; usage: { steps: number; toolCalls: number; tokensIn: number; tokensOut: number; activeMs: number; }; stepIndex: number; ctx: any; } | { id: string; usage: any; stepIndex: any; ctx: any; }, state: { results: never[]; calls: never[]; toolErrors: {}; untrusted: boolean; }, budget: { maxSteps: number; maxTotalTokens: number; maxWallMs: number; maxToolCallsPerStep: number; toolTimeoutMs: number; toolRetries: number; maxToolErrors: number; contextMaxTokens: number; }, options: { store: any; } | { store: any; allowWrites: boolean; } }} param0
 */
async function drive({ agent, input, run, state, budget, options }) {
  const { store } = options;
  const complete = options.complete || aiClient.complete;
  const ctx = run.ctx;
  const def = agent.build(input, ctx);
  const startedAt = Date.now();
  const activeBefore = run.usage.activeMs;
  const spent = () => activeBefore + (Date.now() - startedAt);

  const finish = async (/** @type {string} */ status, /** @type {string} */ reason, /** @type {null | undefined} */ reply, extra = {}) => {
    run.usage.activeMs = spent();
    const degraded = status === 'budget_exceeded';
    const finalReply = degraded ? fallbackReply(def, state) : reply;
    await safely(() => store.finish(ctx.orgId, run.id, { status, reason, usage: run.usage, pending: null, replyPreview: summarize(finalReply, 300) }));
    metrics.observeAgentRun({ agent: agent.name, status, reason, steps: run.usage.steps });
    if (status === 'budget_exceeded') logger.warn('agent run ended on a budget', { agent: agent.name, reason, runId: run.id });
    return result(run, { status, reason, reply: finalReply, degraded, ...extra });
  };

  // ADR 0013 (c2): an agent with a Python definition runs its step loop in the AI service, which reads through the call-back into
  // Node. Anything the service cannot serve (flag off, service down, call-back refused, every provider failed) returns null and
  // this same loop below runs it, so the JavaScript path stays the permanent fallback.
  const served = await driveViaService({
    agent, run, state, budget, options, def, spent,
    helpers: { finish, recordStep, safely, store, metrics, logger },
  });
  if (served) return served;

  for (;;) {
    if (run.usage.steps >= budget.maxSteps) return finish('budget_exceeded', 'max_steps');
    if (run.usage.tokensIn + run.usage.tokensOut >= budget.maxTotalTokens) return finish('budget_exceeded', 'max_tokens');
    const remainingMs = budget.maxWallMs - spent();
    if (remainingMs <= 0) return finish('budget_exceeded', 'max_time');

    const offered = agent.tools.filter(
      (/** @type {{ write: any; name: string | number; }} */ t) => (options.allowWrites || !t.write) && permitted(ctx.role, t) && (state.toolErrors[t.name] || 0) < budget.maxToolErrors
    );
    const folded = foldResults(state.results);
    const usage = {};
    const callStarted = Date.now();
    let response;
    try {
      const completion = {
        promptVersion: def.promptVersion,
        messages: def.buildMessages(folded),
        tools: offered.map(toolForModel),
        agent: true,
        turn: def.turn ? def.turn(folded) : undefined,
        usage,
      };
      response = await withDeadline(
        complete(completion),
        remainingMs
      );
    } catch (err) {
      if (err.code === 'run_time_budget') return finish('budget_exceeded', 'max_time');
      await recordStep(run, options, { type: 'model', promptVersion: def.promptVersion, outcome: 'error', errorCode: err.code || err.name, latencyMs: Date.now() - callStarted });
      await finish('failed', 'model_error', null);
      throw err;
    }

    run.usage.steps += 1;
    run.usage.tokensIn += usage.tokensIn || 0;
    run.usage.tokensOut += usage.tokensOut || 0;
    const calls = response.toolCalls || (response.toolCall ? [response.toolCall] : []);
    await recordStep(run, options, {
      type: 'model',
      promptVersion: def.promptVersion,
      provider: usage.provider,
      model: usage.model,
      tokensIn: usage.tokensIn || 0,
      tokensOut: usage.tokensOut || 0,
      latencyMs: usage.latencyMs ?? Date.now() - callStarted,
      output: calls.length
        ? { kind: 'tool_calls', toolCalls: calls.map((/** @type {{ name: any; args: any; }} */ c) => ({ name: c.name, args: redactSecrets(c.args ?? {}) })) }
        : { kind: 'reply', preview: summarize(response.reply, 300) },
    });

    if (calls.length === 0) return finish('completed', 'answered', response.reply);
    if (calls.length > budget.maxToolCallsPerStep) return finish('budget_exceeded', 'max_tool_calls_per_step');

    for (const call of calls) {
      const outcome = await handleCall({ call, agent, ctx, state, budget, options, run });
      if (outcome.pause) {
        run.usage.activeMs = spent();
        await safely(() => store.setAwaiting(ctx.orgId, run.id, { pending: outcome.pause, usage: run.usage }));
        metrics.observeAgentRun({ agent: agent.name, status: 'awaiting_approval', reason: 'approval_needed', steps: run.usage.steps });
        return result(run, { status: 'awaiting_approval', reason: 'approval_needed', reply: null, degraded: false, pending: { tool: outcome.pause.tool, description: outcome.pause.description, args: outcome.pause.args } });
      }
      state.results.push(outcome.entry);
    }
  }
}

// One requested tool call -> { entry } to feed back, or { pause } for a write that needs approval.
/**
 * @param {{ call: any, agent: any, ctx: any, state: any, budget: any, options: any, run: any }} param0
 */
async function handleCall({ call, agent, ctx, state, budget, options, run }) {
  const tool = agent.tools.find((/** @type {{ name: any; }} */ t) => t.name === call.name);
  const key = `${call.name}:${JSON.stringify(call.args ?? {})}`;
  const refuse = async (/** @type {string} */ code, /** @type {string} */ message, extra = {}) => {
    await recordStep(run, options, { type: 'tool', tool: call.name, args: summarize(call.args), outcome: 'error', errorCode: code, ...extra });
    metrics.observeAgentTool({ agent: agent.name, tool: tool ? tool.name : 'unknown', outcome: code });
    if (tool && !['unknown_tool', 'tool_not_available', 'not_permitted'].includes(code)) state.toolErrors[tool.name] = (state.toolErrors[tool.name] || 0) + 1;
    return { entry: { tool: call.name, ok: false, error: { code, message } } };
  };

  if (!tool) return refuse('unknown_tool', 'There is no such tool.');
  if (!permitted(ctx.role, tool)) return refuse('not_permitted', 'You are not permitted to use this tool.');
  if ((state.toolErrors[tool.name] || 0) >= budget.maxToolErrors) return refuse('tool_disabled', 'This tool has failed too often in this run and is unavailable.');
  if (tool.write && !options.allowWrites) return refuse('tool_not_available', 'This tool is not available in this run.');
  if (state.calls.includes(key)) return refuse('duplicate_call', 'You already called this tool with these arguments; use the earlier result.');

  if (tool.write) {
    if (state.untrusted) return refuse('write_blocked', 'A write is not allowed in a run that read content flagged as an attempt to steer the assistant.');
    const parsed = tool.input.safeParse(call.args ?? {});
    if (!parsed.success) return refuse('invalid_arguments', `The arguments did not match the tool's input: ${parsed.error.issues.slice(0, 5).map((/** @type {{ path: any[]; message: any; }} */ i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`);
    state.calls.push(key);
    // The run stops here. Nothing has been written; the action is described to the user, who decides.
    await recordStep(run, options, { type: 'tool', tool: tool.name, write: true, outcome: 'awaiting_approval', args: summarize(parsed.data) });
    return { pause: { tool: tool.name, args: parsed.data, description: tool.describe(parsed.data), state } };
  }

  state.calls.push(key);
  run.usage.toolCalls += 1;
  const outcome = await executeTool(tool, call.args, ctx, { timeoutMs: budget.toolTimeoutMs, retries: budget.toolRetries });
  await recordStep(run, options, { type: 'tool', ...outcome.trace });
  metrics.observeAgentTool({ agent: agent.name, tool: tool.name, outcome: outcome.ok ? 'ok' : outcome.error.code });
  if (!outcome.ok) {
    state.toolErrors[tool.name] = (state.toolErrors[tool.name] || 0) + 1;
    return { entry: { tool: tool.name, ok: false, error: outcome.error } };
  }
  if (outcome.trace.flagged) state.untrusted = true;
  return { entry: { tool: tool.name, ok: true, data: outcome.data } };
}

/**
 * @param {{ fallback: (arg0: any) => any; }} def
 * @param {{ results: any[]; }} state
 */
function fallbackReply(def, state) {
  if (def.fallback) {
    try {
      return def.fallback(foldResults(state.results));
    } catch (err) {
      logger.warn('agent fallback failed', { error: err.message });
    }
  }
  const found = state.results.filter((/** @type {{ ok: any; }} */ r) => r.ok).map((/** @type {{ tool: any; data: any; }} */ r) => `${r.tool}: ${summarize(r.data, MAX_FALLBACK_CHARS)}`);
  return `I could not finish this within my limits.${found.length ? ` What I found: ${found.join('; ')}` : ''}`;
}

/**
 * @param {{ id: any; usage: any; stepIndex: any; ctx: any; }} run
 * @param {{ store: any; allowWrites?: boolean; }} options
 * @param {{ [s: string]: any; } | ArrayLike<any> | null | undefined} step
 */
async function recordStep(run, options, step) {
  const stored = { index: run.stepIndex++, at: new Date(), ...stripUndefined(redactSecrets(step)) };
  delete stored.validatedArgs;
  if (run.id) await safely(() => options.store.appendStep(run.ctx.orgId, run.id, stored, run.usage));
}

const stripUndefined = (/** @type {ArrayLike<any> | { [s: string]: any; }} */ obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

// A trace that cannot be written must not take the user's request down with it.
/**
 * @param {{ (): any; (): any; (): any; (): any; (): any; }} fn
 */
async function safely(fn) {
  try {
    return await fn();
  } catch (err) {
    logger.warn('agent run record failed', { error: err.message });
    return null;
  }
}

module.exports = { runAgent, resumeRun, foldResults };

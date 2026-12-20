const { errorMessage } = require('../../lib/errorMessage');
const logger = require('../../config/logger');
const metrics = require('../../lib/metrics');
const { executeTool, permitted } = require('./tool');
const { redactSecrets, summarize } = require('./redact');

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
 * @param {{ call: any, agent: any, ctx: any, state: any, budget: any, options?: any, run: any }} param0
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
      logger.warn('agent fallback failed', { error: errorMessage(err) });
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
  /** @type {Record<string, any>} */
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
    logger.warn('agent run record failed', { error: errorMessage(err) });
    return null;
  }
}

module.exports = { fallbackReply, foldResults, handleCall, recordStep, result, safely, withDeadline };

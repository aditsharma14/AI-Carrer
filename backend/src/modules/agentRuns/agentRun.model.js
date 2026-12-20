const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

const RETENTION_DAYS = 30;

// One document per agent run (AGT-01, AI-02): who ran which agent, how it ended and why, what it
// was allowed and what it used, and every step it took (each model call and each tool call with
// its provider, model, prompt version, tokens, latency and a redacted summary). Enough to see what
// happened, to attribute cost, and to replay the run (ai/runtime/replay.js).
//
// Steps are embedded: a run is bounded by its budget (a handful of steps), so the array is small,
// and one document keeps the trace readable as a unit. It lives for RETENTION_DAYS and is then
// removed by the TTL index. Secrets are redacted before anything is written (ai/runtime/redact.js).
const agentRunSchema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    agent: { type: String, required: true },
    status: { type: String, enum: ['running', 'completed', 'budget_exceeded', 'awaiting_approval', 'rejected', 'failed'], default: 'running' },
    // Why it ended: 'answered', a budget ('max_steps', 'max_tokens', 'max_time', 'max_tool_calls_per_step'),
    // 'rejected_by_user', 'model_error'.
    reason: { type: String, default: null },
    budget: { type: Schema.Types.Mixed, required: true },
    usage: {
      steps: { type: Number, default: 0 },
      toolCalls: { type: Number, default: 0 },
      tokensIn: { type: Number, default: 0 },
      tokensOut: { type: Number, default: 0 },
      activeMs: { type: Number, default: 0 },
    },
    steps: { type: [Schema.Types.Mixed], default: [] },
    // Set while status is 'awaiting_approval': the action waiting for the user, and the loop state
    // needed to continue after the decision.
    pending: { type: Schema.Types.Mixed, default: null },
    // The agent's own input, kept only for a run that can pause (so it can be rebuilt on resume).
    input: { type: Schema.Types.Mixed, default: null },
    replyPreview: { type: String, default: null },
    startedAt: { type: Date, default: Date.now },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

agentRunSchema.index({ orgId: 1, userId: 1, startedAt: -1 });
agentRunSchema.index({ startedAt: 1 }, { expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 });
agentRunSchema.plugin(tenantScopePlugin);

module.exports = model('AgentRun', agentRunSchema);
/** @type {any} */ (module.exports).RETENTION_DAYS = RETENTION_DAYS;

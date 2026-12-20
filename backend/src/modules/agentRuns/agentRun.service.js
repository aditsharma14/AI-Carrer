const agentRunRepository = require('./agentRun.repository');
const { getAgent } = require('../../ai/agents');
const { resumeRun } = require('../../ai/runtime/runtime');
const membershipRepository = require('../identity/membership.repository');
const ApiError = require('../../lib/ApiError');
const auditService = require('../audit/audit.service');

// What a client may see of a run. Steps carry redacted summaries, never raw tool output.
/**
 * @param {{ orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; agent: string; status: "running" | "completed" | "budget_exceeded" | "awaiting_approval" | "rejected" | "failed"; budget: any; steps: any[]; startedAt: NativeDate; input?: any; pending?: any; usage?: { steps: number; toolCalls: number; tokensIn: number; tokensOut: number; activeMs: number; } | null | undefined; reason?: string | null | undefined; replyPreview?: string | null | undefined; finishedAt?: NativeDate | null | undefined; createdAt: NativeDate; updatedAt: NativeDate; } & { _id: import("mongoose").Types.ObjectId; } & { __v: number; } & Required<{ _id: import("mongoose").Types.ObjectId; }>} run
 */
function present(run) {
  return {
    id: String(run._id),
    agent: run.agent,
    status: run.status,
    reason: run.reason,
    budget: run.budget,
    usage: run.usage,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    pending: run.pending ? { tool: run.pending.tool, description: run.pending.description, args: run.pending.args } : null,
    steps: run.steps,
  };
}

// A run is visible to the person who started it and to an org_admin of the organization it ran in.
// Anyone else gets the same 404 as for a run that does not exist: its existence is not revealed.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} runId
 */
async function getRun(orgId, userId, runId) {
  const run = await agentRunRepository.findByIdScoped(orgId, runId);
  if (!run) throw ApiError.notFound('Agent run');
  if (String(run.userId) !== String(userId)) {
    const membership = await membershipRepository.findByOrgAndUser(orgId, userId);
    if (!membership || membership.status !== 'active' || membership.role !== 'org_admin') throw ApiError.notFound('Agent run');
  }
  return present(run);
}

// The owner's decision on a run waiting for approval. Only the owner can decide, and only once:
// claimAwaiting is a compare-and-set, so a second request finds the run no longer waiting.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} runId
 * @param {string} decision
 */
async function decide(orgId, userId, runId, decision) {
  const claimed = await agentRunRepository.claimAwaiting(orgId, userId, runId);
  if (!claimed) {
    const exists = await agentRunRepository.findByIdScoped(orgId, runId);
    if (!exists || String(exists.userId) !== String(userId)) throw ApiError.notFound('Agent run');
    throw ApiError.conflict('This run is not waiting for approval');
  }
  const agent = getAgent(claimed.agent);
  if (!agent) throw ApiError.badRequest('This run cannot be resumed');

  await auditService.record(orgId, userId, `agent.write_${decision === 'approve' ? 'approved' : 'rejected'}`, {
    targetType: 'AgentRun',
    targetId: claimed._id,
    metadata: { agent: claimed.agent, tool: claimed.pending?.tool },
  });

  const outcome = await resumeRun({ agent, run: claimed, decision, ctx: { orgId, userId } });
  // An agent may keep the outcome somewhere the user will look for it (the coach: the conversation the run came from).
  if (typeof /** @type {any} */ (agent).recordDecisionReply === 'function') await /** @type {any} */ (agent).recordDecisionReply({ orgId, userId, input: claimed.input, decision, outcome });
  return { runId: outcome.runId, status: outcome.status, reason: outcome.reason, reply: outcome.reply, pending: outcome.pending || null };
}

module.exports = { getRun, decide, present };

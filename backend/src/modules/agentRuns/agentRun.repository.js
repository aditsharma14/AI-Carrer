const AgentRun = require('./agentRun.model');

// Every method names the tenant. The runtime writes through this (or through the in-memory
// store with the same shape, ai/runtime/memoryStore.js, for tests and evaluation).
module.exports = {
  /**
   * @param {any} orgId
   * @param {Partial<{ orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; agent: string; status: "running" | "completed" | "budget_exceeded" | "awaiting_approval" | "rejected" | "failed"; budget: any; steps: any[]; startedAt: NativeDate; reason?: string | null | undefined; usage?: { steps: number; toolCalls: number; tokensIn: number; tokensOut: number; activeMs: number; } | null | undefined; pending?: any; input?: any; replyPreview?: string | null | undefined; finishedAt?: NativeDate | null | undefined; } & import("mongoose").DefaultTimestampProps>} doc
   */
  async create(orgId, doc) {
    const run = await AgentRun.create({ orgId, ...doc });
    return { id: String(run._id) };
  },

  /**
   * @param {any} orgId
   * @param {any} id
   * @param {any} step
   * @param {any} usage
   */
  appendStep(orgId, id, step, usage) {
    return AgentRun.updateOne({ _id: id, orgId }, { $push: { steps: step }, $set: { usage } });
  },

  /**
   * @param {any} orgId
   * @param {any} id
   * @param {(import("mongoose").AnyKeys<{ orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; agent: string; status: "running" | "completed" | "budget_exceeded" | "awaiting_approval" | "rejected" | "failed"; budget: any; steps: any[]; startedAt: NativeDate; reason?: string | null | undefined; usage?: { steps: number; toolCalls: number; tokensIn: number; tokensOut: number; activeMs: number; } | null | undefined; pending?: any; input?: any; replyPreview?: string | null | undefined; finishedAt?: NativeDate | null | undefined; } & import("mongoose").DefaultTimestampProps> & import("mongoose").AnyObject) | undefined} patch
   */
  finish(orgId, id, patch) {
    return AgentRun.updateOne({ _id: id, orgId }, { $set: { ...patch, finishedAt: new Date() } });
  },

  /**
   * @param {any} orgId
   * @param {any} id
   * @param {{ pending: any, usage: any }} param2
   */
  setAwaiting(orgId, id, { pending, usage }) {
    return AgentRun.updateOne({ _id: id, orgId }, { $set: { status: 'awaiting_approval', reason: 'approval_needed', pending, usage } });
  },

  // Compare-and-set: only the first decision on a paused run wins, so a double click or two
  // devices cannot run the write twice. Returns the run as it was while paused, or null.
  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {any} id
   */
  claimAwaiting(orgId, userId, id) {
    return AgentRun.findOneAndUpdate(
      { _id: id, orgId, userId, status: 'awaiting_approval' },
      { $set: { status: 'running', reason: null } },
      { new: false }
    ).lean();
  },

  /**
   * @param {any} orgId
   * @param {any} id
   */
  findByIdScoped(orgId, id) {
    return AgentRun.findOne({ _id: id, orgId }).lean();
  },
};

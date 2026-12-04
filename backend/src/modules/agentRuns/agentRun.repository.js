const AgentRun = require('./agentRun.model');

// Every method names the tenant. The runtime writes through this (or through the in-memory
// store with the same shape, ai/runtime/memoryStore.js, for tests and evaluation).
module.exports = {
  async create(orgId, doc) {
    const run = await AgentRun.create({ orgId, ...doc });
    return { id: String(run._id) };
  },

  appendStep(orgId, id, step, usage) {
    return AgentRun.updateOne({ _id: id, orgId }, { $push: { steps: step }, $set: { usage } });
  },

  finish(orgId, id, patch) {
    return AgentRun.updateOne({ _id: id, orgId }, { $set: { ...patch, finishedAt: new Date() } });
  },

  setAwaiting(orgId, id, { pending, usage }) {
    return AgentRun.updateOne({ _id: id, orgId }, { $set: { status: 'awaiting_approval', reason: 'approval_needed', pending, usage } });
  },

  // Compare-and-set: only the first decision on a paused run wins, so a double click or two
  // devices cannot run the write twice. Returns the run as it was while paused, or null.
  claimAwaiting(orgId, userId, id) {
    return AgentRun.findOneAndUpdate(
      { _id: id, orgId, userId, status: 'awaiting_approval' },
      { $set: { status: 'running', reason: null } },
      { new: false }
    ).lean();
  },

  findByIdScoped(orgId, id) {
    return AgentRun.findOne({ _id: id, orgId }).lean();
  },
};

// The AgentRun store with nothing behind it: same methods as modules/agentRuns/agentRun.repository.js,
// runs kept in a Map. Used by unit tests, the agent evaluation and replay, where no database
// should be involved.
function createMemoryStore() {
  const runs = new Map();
  let next = 0;
  return {
    runs,
    /**
     * @param {any} orgId
     * @param {any} doc
     */
    async create(orgId, doc) {
      const id = `mem-${++next}`;
      runs.set(id, { _id: id, orgId, steps: [], pending: null, ...doc });
      return { id };
    },
    /**
     * @param {any} orgId
     * @param {any} id
     * @param {any} step
     * @param {any} usage
     */
    async appendStep(orgId, id, step, usage) {
      const run = runs.get(id);
      run.steps.push(step);
      run.usage = usage;
    },
    /**
     * @param {any} orgId
     * @param {any} id
     * @param {any} patch
     */
    async finish(orgId, id, patch) {
      Object.assign(runs.get(id), patch, { finishedAt: new Date() });
    },
    /**
     * @param {any} orgId
     * @param {any} id
     * @param {{ pending: any, usage: any }} param2
     */
    async setAwaiting(orgId, id, { pending, usage }) {
      Object.assign(runs.get(id), { status: 'awaiting_approval', reason: 'approval_needed', pending, usage });
    },
    /**
     * @param {any} orgId
     * @param {any} userId
     * @param {any} id
     */
    async claimAwaiting(orgId, userId, id) {
      const run = runs.get(id);
      if (!run || run.status !== 'awaiting_approval' || String(run.userId) !== String(userId)) return null;
      const before = { ...run };
      Object.assign(run, { status: 'running', reason: null });
      return before;
    },
    /**
     * @param {any} orgId
     * @param {any} id
     */
    async findByIdScoped(orgId, id) {
      const run = runs.get(id);
      return run && String(run.orgId) === String(orgId) ? run : null;
    },
  };
}

module.exports = { createMemoryStore };

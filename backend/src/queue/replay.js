// D2: replay of dead-lettered work. The durable dead-letter record is the AiJob row in `failed_needs_review` (BullMQ keeps its own
// failed job for a day only). Replay is deliberate and bounded:
//   - for ONE organization (the repository is tenant-scoped), optionally one job type, at most `limit` rows (default 20, max 200);
//   - dry run by default: it lists what it would replay and changes nothing;
//   - with `apply`, each row goes failed -> queued by compare-and-set (a row someone already replayed is skipped), the stale BullMQ
//     failed job with the same id is removed (otherwise BullMQ would ignore the add), and the job is added again with its stored payload.
//   - a row that cannot be added again is put back to failed, so replay never leaves a queued row with no job behind it.
/**
 * @param {{ repository: any, queues: any, routes: any, addBounded: any, bullJobId: any, markFailed: any, logger?: any }} param0
 */
function createReplay({ repository, queues, routes, addBounded, bullJobId, markFailed, logger = console }) {
  /**
   * @param {{ orgId: any, type: any, limit?: any, apply?: any }} param0
   */
  return async function replayFailed({ orgId, type, limit = 20, apply = false }) {
    if (!orgId) throw new Error('replay needs an orgId');
    const cap = Math.min(Math.max(Number(limit) || 20, 1), 200);
    const rows = await repository.listFailed(orgId, { type, limit: cap });
    /** @type {any} */
    const summary = { found: rows.length, dryRun: !apply, replayed: 0, skipped: 0, failed: 0, ids: [] };
    for (const row of rows) {
      const route = routes[row.type];
      if (!route) { summary.failed += 1; logger.error('replay: unknown job type', { aiJobId: String(row._id), type: row.type }); continue; }
      summary.ids.push(String(row._id));
      if (!apply) continue;
      const claimed = await repository.requeueFailed(orgId, row._id);
      if (!claimed) { summary.skipped += 1; continue; }
      try {
        const id = bullJobId(row._id);
        const old = await queues[route.queueName].getJob(id);
        if (old) await old.remove();
        await addBounded(route.queueName, route.jobName, { aiJobId: String(row._id), orgId: String(orgId), ...row.payload }, { jobId: id });
        summary.replayed += 1;
      } catch (err) {
        summary.failed += 1;
        logger.error('replay: could not add the job again; marking it failed again', { aiJobId: String(row._id), error: errorMessage(err) });
        await markFailed(orgId, row._id, `replay failed: ${errorMessage(err)}`);
      }
    }
    return summary;
  };
}

module.exports = { createReplay };const { errorMessage } = require('../lib/errorMessage');


const { errorMessage } = require('../lib/errorMessage');
const env = require('../config/env');
const logger = require('../config/logger');
const aiJobRepository = require('../modules/aiJobs/aiJob.repository');
const { queues, AI_JOB_ROUTES, addBounded, bullJobId } = require('./queues');

// DATA-03: an AiJob row and its BullMQ job are written one after the other, and
// Redis is not part of any Mongo transaction. If the process dies between the two,
// or Redis drops a job, the row sits 'queued' forever and the user's poll never ends.
// The sweeper finds rows still 'queued' after sweepAgeMs and puts them back on the
// queue. It is safe to run any number of times, from any number of workers:
//   - the BullMQ job id is derived from the AiJob id, so adding a job that is
//     already on the queue (waiting, delayed, active, or kept after completion) is
//     ignored by BullMQ, and we do not even try (`getJob` first);
//   - it never changes an AiJob row.
async function sweepOnce({ olderThanMs = env.queue.sweepAgeMs, limit = 100, now = Date.now() } = {}) {
  const stale = await aiJobRepository.findStaleQueued(new Date(now - olderThanMs), limit);
  const summary = { found: stale.length, requeued: 0, alreadyQueued: 0, failed: 0 };

  for (const aiJob of stale) {
    const route = AI_JOB_ROUTES[aiJob.type];
    if (!route) {
      logger.error('sweeper: unknown AiJob type', { aiJobId: String(aiJob._id), type: aiJob.type });
      summary.failed += 1;
      continue;
    }
    try {
      const id = bullJobId(aiJob._id);
      if (await queues[route.queueName].getJob(id)) {
        summary.alreadyQueued += 1;
        continue;
      }
      await addBounded(route.queueName, route.jobName, { aiJobId: String(aiJob._id), orgId: String(aiJob.orgId), ...aiJob.payload }, { jobId: id });
      summary.requeued += 1;
      logger.warn('sweeper: re-enqueued a stranded AiJob', { aiJobId: String(aiJob._id), type: aiJob.type });
    } catch (err) {
      summary.failed += 1;
      logger.error('sweeper: could not re-enqueue', { aiJobId: String(aiJob._id), error: errorMessage(err) });
    }
  }
  return summary;
}

// Runs sweepOnce on an interval inside the worker process. A run that is still
// going when the next tick fires makes that tick a no-op. The timer is unref'd so
// it never keeps the process alive on its own.
function startSweeper({ intervalMs = env.queue.sweepIntervalMs } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await sweepOnce();
    } catch (err) {
      logger.error('sweeper run failed', { error: errorMessage(err) });
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

module.exports = { sweepOnce, startSweeper };

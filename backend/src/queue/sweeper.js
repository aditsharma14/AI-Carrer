const { errorMessage } = require('../lib/errorMessage');
const env = require('../config/env');
const logger = require('../config/logger');
const aiJobRepository = require('../modules/aiJobs/aiJob.repository');
const { queues, AI_JOB_ROUTES, addBounded, bullJobId } = require('./queues');
const { runFinalFailure } = require('./finalFailure');

// DATA-03: an AiJob row and its BullMQ job are written one after the other, and
// Redis is not part of any Mongo transaction. If the process dies between the two,
// or Redis drops a job, the row sits 'queued' forever and the user's poll never ends.
// The sweeper finds rows still 'queued' after sweepAgeMs and puts them back on the
// queue. It is safe to run any number of times, from any number of workers:
//   - the BullMQ job id is derived from the AiJob id, so adding a job that is
//     already on the queue (waiting, delayed, active, or kept after completion) is
//     ignored by BullMQ, and we do not even try (`getJob` first);
//   - for a stranded 'queued' row it changes nothing in Mongo. A row can also be 'queued' behind a BullMQ job that already FINISHED (the worker
//     holding it was cut off, reclaimLostJobs put the row back, then that worker's job ended): BullMQ ignores an add with the id of a job it
//     keeps, so the finished job is removed first, or the row would wait for an hour and then for nothing;
//   - reclaimLostJobs below does change rows: processing -> queued, or -> failed_needs_review once a job has been lost too often.
async function sweepOnce({ olderThanMs = env.queue.sweepAgeMs, leaseMs = env.queue.leaseMs, limit = 100, now = Date.now(), maxReclaims = env.queue.maxReclaims } = {}) {
  const stale = await aiJobRepository.findStaleQueued(new Date(now - olderThanMs), limit);
  const summary = { found: stale.length, requeued: 0, alreadyQueued: 0, failed: 0, reclaimed: 0, stopped: 0 };

  for (const aiJob of stale) {
    const route = AI_JOB_ROUTES[aiJob.type];
    if (!route) {
      logger.error('sweeper: unknown AiJob type', { aiJobId: String(aiJob._id), type: aiJob.type });
      summary.failed += 1;
      continue;
    }
    try {
      const id = bullJobId(aiJob._id);
      const existing = await queues[route.queueName].getJob(id);
      if (existing) {
        const state = await existing.getState();
        if (state === 'completed' || state === 'failed') await existing.remove();
        else {
          summary.alreadyQueued += 1;
          continue;
        }
      }
      await addBounded(route.queueName, route.jobName, { aiJobId: String(aiJob._id), orgId: String(aiJob.orgId), ...aiJob.payload }, { jobId: id });
      summary.requeued += 1;
      logger.warn('sweeper: re-enqueued a stranded AiJob', { aiJobId: String(aiJob._id), type: aiJob.type });
    } catch (err) {
      summary.failed += 1;
      logger.error('sweeper: could not re-enqueue', { aiJobId: String(aiJob._id), error: errorMessage(err) });
    }
  }
  await reclaimLostJobs({ leaseMs, limit, now, summary, maxReclaims });
  return summary;
}

// A worker that dies while it holds a job leaves the row 'processing'. BullMQ redelivers the job, but the redelivery finds the lease still
// running and gives up (queue/runAiJob.js), and the sweeper above only looks at 'queued' rows, so the user's poll would never end (found by
// the worker-kill drill, docs/DRILLS.md). Once the lease has run out the row is set back to 'queued' (a compare-and-set, so two sweepers
// cannot both do it) and put back on the queue; a BullMQ job left behind in a finished state is removed first, because BullMQ ignores an add
// with the id of a job it still keeps. A worker that is slow but alive is not reclaimed: it renews the lease (queue/runAiJob.js), and if it
// is cut off anyway its result is refused because its claim token is no longer the current one. A row reclaimed `maxReclaims` times already
// (a job that takes its worker down every time it runs) is stopped instead, as failed_needs_review with a message that says so.
/** @param {{ leaseMs: number, limit: number, now: number, summary: any, maxReclaims: number }} param0 */
async function reclaimLostJobs({ leaseMs, limit, now, summary, maxReclaims }) {
  const cutoff = new Date(now - leaseMs);
  const lost = await aiJobRepository.findExpiredProcessing(cutoff, limit);
  for (const aiJob of lost) {
    const route = AI_JOB_ROUTES[aiJob.type];
    if (!route) {
      logger.error('sweeper: unknown AiJob type', { aiJobId: String(aiJob._id), type: aiJob.type });
      summary.failed += 1;
      continue;
    }
    try {
      const id = bullJobId(aiJob._id);
      const won = await aiJobRepository.reclaimExpired(aiJob.orgId, aiJob._id, cutoff, { maxReclaims });
      if (!won) {
        // finished, or another sweeper took it, or it has been lost too often
        const stopped = await aiJobRepository.failExhausted(aiJob.orgId, aiJob._id, cutoff, maxReclaims);
        if (stopped) {
          summary.stopped += 1;
          logger.error('sweeper: stopped a job whose worker was lost every time it ran', { aiJobId: String(aiJob._id), type: aiJob.type, reclaims: stopped.reclaims });
          await queues[route.queueName].getJob(id).then((j) => j?.remove()).catch(() => {}); // best effort: an active job stays locked until BullMQ's lock expires
          // The same cleanup the job type runs when its last attempt fails (resume-parse: fail the resume, delete the file). Only the sweeper whose
          // failExhausted won gets here, so it runs once.
          await runFinalFailure(route.queueName, { aiJobId: String(aiJob._id), orgId: String(aiJob.orgId), ...aiJob.payload }, new Error(String(stopped.error)));
        }
        continue;
      }
      const old = await queues[route.queueName].getJob(id);
      if (old) {
        const state = await old.getState();
        if (state === 'failed' || state === 'completed') await old.remove();
        else continue; // still waiting, delayed or active: it will run and find the row queued
      }
      await addBounded(route.queueName, route.jobName, { aiJobId: String(aiJob._id), orgId: String(aiJob.orgId), ...aiJob.payload }, { jobId: id });
      summary.reclaimed += 1;
      logger.warn('sweeper: re-queued a job whose worker was lost', { aiJobId: String(aiJob._id), type: aiJob.type });
    } catch (err) {
      summary.failed += 1;
      logger.error('sweeper: could not re-queue a lost job', { aiJobId: String(aiJob._id), error: errorMessage(err) });
    }
  }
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

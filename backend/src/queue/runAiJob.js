const { errorMessage } = require('../lib/errorMessage');
const { UnrecoverableError } = require('bullmq');
const env = require('../config/env');
const logger = require('../config/logger');
const aiJobRepository = require('../modules/aiJobs/aiJob.repository');
const { payloadVersionProblem } = require('./payload');
const { runWithTenant } = require('../lib/requestContext');
const { registerFinalFailure } = require('./finalFailure');

// The ONE place an AI job's lifecycle is managed (JOB-01, DEBT-01). It replaces the
// claim / try / markFailed / rethrow block that was copied into five processors.
//
//   queued ──claim──▶ processing ──complete──▶ done
//                         │  ▲
//             not final   │  │ claim again (BullMQ retry)
//             failure     ▼  │
//                       queued          final failure ──▶ failed_needs_review
//
// Every arrow is a compare-and-set on the AiJob row (the update's filter names the
// status it expects), so two deliveries of the same job cannot both win:
//   - a job that is already `done` or `failed_needs_review` is acknowledged and
//     nothing is redone (a duplicate or stalled-job re-delivery);
//   - a job another delivery is working on is not touched; this delivery throws so
//     BullMQ retries it later, and takes over only if that other delivery's lease
//     (AI_JOB_LEASE_MS) has run out, which means it crashed;
//   - a failure is shown to the user (`failed_needs_review`) ONLY on the final
//     attempt. An earlier failure puts the row back to `queued` and rethrows, so
//     BullMQ retries and a client polling the job never sees "failed" for work that
//     goes on to succeed.
//
// handler(data, { aiJobId, orgId, job }) does the work and returns the result to
// store. It must be safe to run again after a partial success (use the AiJob id as an
// idempotency key for anything it creates).
//   onDone(data, result)      runs after the result is recorded. Its errors are logged
//                             and swallowed: finished work is never undone or re-run
//                             because a follow-up (a notification) failed.
//   onFinalFailure(data, err) runs once, on the final failed attempt, for cleanup, and only if this claim is the one that recorded the failure
//                             (a stale worker's cleanup would hurt the newer claim). The sweeper runs it too, when it stops a job that was lost too often.
// A handler cannot be cancelled, and while it runs the heartbeat keeps its lease alive, so one that never returns would hold its job for ever.
// Past AI_JOB_MAX_RUN_MS the job is stopped (the error is unrecoverable: a retry of a hang is another hang) and the heartbeat stops with it; the
// handler is left to finish or not, and its late result is refused at the write, like any stale handler's (ADR 0034).
/**
 * @param {Promise<any>} work
 * @param {number} maxRunMs
 */
function withDeadline(work, maxRunMs) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const deadline = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new UnrecoverableError(`the job ran longer than ${maxRunMs} ms (AI_JOB_MAX_RUN_MS) and was stopped; it may be hung, so look at the worker log around its id before replaying it`)), maxRunMs);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/**
 * @param {any} queueName
 * @param {(arg0: any, arg1: { aiJobId: any; orgId: any; job: any; }) => any} handler
 * @param {{ onDone?: any, onFinalFailure?: any }} param2
 */
function runAiJob(queueName, handler, { onDone, onFinalFailure } = {}) {
  // The sweeper ends jobs too (a job lost too often is stopped), and must run the same cleanup: see queue/finalFailure.js.
  if (onFinalFailure) registerFinalFailure(queueName, onFinalFailure);
  // The tenant travels in the job payload; running the whole job inside its context attributes logs and AI cost to that tenant (R7 gap).
  return function processAiJob(/** @type {{ data: { orgId: any; aiJobId: any; }; }} */ job) {
    return runWithTenant(job.data?.orgId, () => processInTenant(/** @type {any} */ (job)), job.data?.aiJobId && `job:${job.data.aiJobId}`);
  };

  /**
   * @param {{ data: any; opts: { attempts: number; }; attemptsMade: any; }} job
   */
  async function processInTenant(job) {
    const data = job.data || {};
    const { aiJobId, orgId } = data;
    const log = { queue: queueName, aiJobId };

    const versionProblem = payloadVersionProblem(data);
    if (versionProblem) {
      logger.error('ai job refused: unsupported payload version', { ...log, problem: versionProblem });
      await aiJobRepository.markFailed(orgId, aiJobId, versionProblem);
      return; // not rethrown: a retry cannot make an unknown version understood
    }

    const claimed = await aiJobRepository.claim(orgId, aiJobId, { leaseMs: env.queue.leaseMs, maxReclaims: env.queue.maxReclaims });
    if (!claimed) {
      const current = await aiJobRepository.findByIdScoped(orgId, aiJobId);
      if (!current) {
        logger.warn('ai job skipped: the AiJob row no longer exists', log);
        return;
      }
      if (current.status === 'done' || current.status === 'failed_needs_review') {
        logger.info('ai job skipped: already finished (duplicate delivery)', { ...log, status: current.status });
        return;
      }
      // 'processing' with a live lease: someone else is on it. (Or reclaimed too often: the sweeper stops it, see queue/sweeper.js.)
      throw new Error(`AiJob ${aiJobId} is being processed by another delivery`);
    }

    const claimToken = String(claimed.claimToken);
    const stopHeartbeat = startHeartbeat(orgId, aiJobId, claimToken, log);
    let result;
    try {
      result = await withDeadline(handler(data, { aiJobId, orgId, job }), env.queue.maxRunMs);
    } catch (err) {
      stopHeartbeat();
      const attempts = job.opts?.attempts ?? 1; // a bare job object (no queue) counts as one attempt
      const isFinal = (job.attemptsMade ?? 0) + 1 >= attempts || err instanceof UnrecoverableError;
      logger.error('ai job attempt failed', { ...log, attempt: (job.attemptsMade ?? 0) + 1, of: attempts, final: isFinal, error: errorMessage(err) });
      await recordFailure(data, /** @type {Error} */ (err), { claimToken, isFinal, log });
      throw err; // BullMQ's own retry and backoff (queue/queues.js) take it from here
    }

    stopHeartbeat();
    const recorded = await aiJobRepository.complete(orgId, aiJobId, result ?? null, claimToken);
    if (!recorded) {
      // Not our claim any more: the lease ran out and the row was reclaimed or taken over. The newer claim, not this result, decides.
      logger.warn('ai job finished but its claim was no longer the current one; result not recorded', log);
      return;
    }

    if (onDone) {
      try {
        await onDone(data, result);
      } catch (err) {
        logger.error('ai job follow-up failed (the job itself succeeded)', { ...log, error: errorMessage(err) });
      }
    }
  }

  // Writes the end of a failed attempt under the claim that holds the row: back to 'queued' for a retry, or failed_needs_review on the last
  // attempt. A failure here is logged, never thrown over the handler's own error.
  /** @param {any} data @param {Error} err @param {{ claimToken: string, isFinal: boolean, log: Record<string, any> }} param2 */
  async function recordFailure(data, err, { claimToken, isFinal, log }) {
    const { aiJobId, orgId } = data;
    try {
      if (!isFinal) {
        await aiJobRepository.release(orgId, aiJobId, errorMessage(err), claimToken);
        return;
      }
      const recorded = await aiJobRepository.markFailed(orgId, aiJobId, errorMessage(err), claimToken);
      // The cleanup (fail the resume, delete its file) belongs to the claim that recorded the failure. If markFailed matched nothing, the
      // claim was lost: a newer claim is working (or has finished) and must not have its resume failed or its file deleted from under it.
      if (!recorded) logger.warn('ai job failed but its claim was no longer the current one; failure and cleanup left to the newer claim', log);
      else if (onFinalFailure) await onFinalFailure(data, err);
    } catch (bookkeepingErr) {
      logger.error('ai job bookkeeping failed after an error', { ...log, error: errorMessage(bookkeepingErr) });
    }
  }

  // Renews the lease while the handler runs, so a slow job is not mistaken for a lost worker. Stops by itself when a renewal finds the claim
  // gone (the row was reclaimed or taken over): the handler cannot be cancelled, but its result will be refused. A failed renewal (Mongo
  // briefly down) is logged and tried again at the next beat; the lease is three beats long.
  /** @param {any} orgId @param {any} aiJobId @param {string} claimToken @param {Record<string, any>} log */
  function startHeartbeat(orgId, aiJobId, claimToken, log) {
    const every = env.queue.heartbeatMs || Math.floor(env.queue.leaseMs / 3);
    let beating = false;
    const timer = setInterval(async () => {
      if (beating) return;
      beating = true;
      try {
        const still = await aiJobRepository.heartbeat(orgId, aiJobId, claimToken);
        if (!still) {
          clearInterval(timer);
          logger.warn('ai job lost its claim while running (the lease was taken over); its result will not be recorded', log);
        }
      } catch (err) {
        logger.error('ai job heartbeat failed', { ...log, error: errorMessage(err) });
      } finally {
        beating = false;
      }
    }, every);
    timer.unref?.();
    return () => clearInterval(timer);
  }
}

module.exports = { runAiJob };

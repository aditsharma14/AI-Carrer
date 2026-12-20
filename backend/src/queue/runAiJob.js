const { errorMessage } = require('../lib/errorMessage');
const { UnrecoverableError } = require('bullmq');
const env = require('../config/env');
const logger = require('../config/logger');
const aiJobRepository = require('../modules/aiJobs/aiJob.repository');
const { payloadVersionProblem } = require('./payload');
const { runWithTenant } = require('../lib/requestContext');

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
//   onFinalFailure(data, err) runs once, on the final failed attempt, for cleanup.
/**
 * @param {any} queueName
 * @param {(arg0: any, arg1: { aiJobId: any; orgId: any; job: any; }) => any} handler
 * @param {{ onDone?: any, onFinalFailure?: any }} param2
 */
function runAiJob(queueName, handler, { onDone, onFinalFailure } = {}) {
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

    const claimed = await aiJobRepository.claim(orgId, aiJobId, { leaseMs: env.queue.leaseMs });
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
      // 'processing' with a live lease: someone else is on it.
      throw new Error(`AiJob ${aiJobId} is being processed by another delivery`);
    }

    let result;
    try {
      result = await handler(data, { aiJobId, orgId, job });
    } catch (err) {
      const attempts = job.opts?.attempts ?? 1; // a bare job object (no queue) counts as one attempt
      const isFinal = (job.attemptsMade ?? 0) + 1 >= attempts || err instanceof UnrecoverableError;
      logger.error('ai job attempt failed', { ...log, attempt: (job.attemptsMade ?? 0) + 1, of: attempts, final: isFinal, error: errorMessage(err) });
      try {
        if (isFinal) {
          await aiJobRepository.markFailed(orgId, aiJobId, errorMessage(err));
          if (onFinalFailure) await onFinalFailure(data, err);
        } else {
          await aiJobRepository.release(orgId, aiJobId, errorMessage(err));
        }
      } catch (bookkeepingErr) {
        logger.error('ai job bookkeeping failed after an error', { ...log, error: errorMessage(bookkeepingErr) });
      }
      throw err; // BullMQ's own retry and backoff (queue/queues.js) take it from here
    }

    const recorded = await aiJobRepository.complete(orgId, aiJobId, result ?? null);
    if (!recorded) {
      // Not 'processing' any more: our lease ran out and another delivery took over.
      logger.warn('ai job finished but its state had moved on; result not recorded', log);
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
}

module.exports = { runAiJob };

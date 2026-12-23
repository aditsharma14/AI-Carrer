const { randomUUID } = require('node:crypto');
const AiJob = require('./aiJob.model');

// A reclaim limit that is never reached, for callers that do not pass one.
const NO_LIMIT = Number.MAX_SAFE_INTEGER;

// A claim token is the string the claim was given. Anything else (an operator object such as { $ne: 'x' }, a number, an empty string) is no
// token and matches no row: the filters below put the value into a query, so an object would match every claim (audit round 2, m5).
const isClaimToken = (/** @type {any} */ token) => typeof token === 'string' && token !== '';

module.exports = {
  /**
   * @param {{ orgId: any, type: any, createdBy: any, payload: { v: number; } }} param0
   */
  create({ orgId, type, createdBy, payload }) {
    return AiJob.create({ orgId, type, createdBy, payload });
  },

  // CROSS-TENANT on purpose (allowCrossTenant): the sweeper is a system process that
  // serves every organization, so it has no single orgId to filter by. It reads only
  // stranded 'queued' rows and re-adds them to the queue under their own orgId; it
  // changes no data and returns nothing to any user.
  /**
   * @param {Date} olderThan
   */
  findStaleQueued(olderThan, limit = 100) {
    return AiJob.find({ status: 'queued', updatedAt: { $lt: olderThan } }, null, { allowCrossTenant: true })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean();
  },

  // CROSS-TENANT on purpose, like findStaleQueued: rows still 'processing' whose lease ran out, so the worker that held them is gone.
  /** @param {Date} cutoff */
  findExpiredProcessing(cutoff, limit = 100) {
    return AiJob.find({ status: 'processing', updatedAt: { $lt: cutoff } }, null, { allowCrossTenant: true }).sort({ updatedAt: 1 }).limit(limit).lean();
  },

  // processing -> queued for a row whose lease ran out (the sweeper, after a worker died). Compare-and-set on the status AND the lease, so a
  // row that finished, or that another sweeper already took, matches nothing. It counts the reclaim and drops the claim token, so the lost
  // holder (if it was only slow) is refused from now on. A row already reclaimed `maxReclaims` times matches nothing: see failExhausted.
  /** @param {any} orgId @param {any} jobId @param {Date} cutoff @param {{ maxReclaims?: number }} [options] */
  reclaimExpired(orgId, jobId, cutoff, { maxReclaims = NO_LIMIT } = {}) {
    return AiJob.findOneAndUpdate(
      { _id: jobId, orgId, status: 'processing', updatedAt: { $lt: cutoff }, reclaims: { $not: { $gte: maxReclaims } } },
      { $set: { status: 'queued', claimToken: null, lastError: 'the worker holding this job was lost (its lease ran out); queued again' }, $inc: { reclaims: 1 } },
      { returnDocument: 'after' }
    );
  },

  // processing -> failed_needs_review for a row whose lease ran out for the maxReclaims-th time: a job that takes its worker down on every
  // delivery. Same compare-and-set as reclaimExpired, with the opposite test on the counter.
  /** @param {any} orgId @param {any} jobId @param {Date} cutoff @param {number} maxReclaims */
  failExhausted(orgId, jobId, cutoff, maxReclaims) {
    const message = `the worker running this job was lost ${maxReclaims + 1} times (the run and each of ${maxReclaims} reclaims; its lease ran out each time, counted since the job was created or last replayed), so it was stopped and needs review; it may crash the worker`;
    return AiJob.findOneAndUpdate(
      { _id: jobId, orgId, status: 'processing', updatedAt: { $lt: cutoff }, reclaims: { $gte: maxReclaims } },
      { $set: { status: 'failed_needs_review', claimToken: null, error: message } },
      { returnDocument: 'after' }
    );
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   */
  findByIdScoped(orgId, jobId) {
    return AiJob.findOne({ _id: jobId, orgId });
  },

  // The state machine (see queue/runAiJob.js). Every transition is a compare-and-set:
  // the filter names the status the row must be in, so a delivery that lost the race
  // matches nothing and gets null back instead of overwriting the winner. orgId is
  // mandatory (the tenant plugin refuses an update without it).

  // queued -> processing, counting the attempt, under a new claim token (the holder presents it from then on). Also takes over a 'processing'
  // row whose lease has run out (the worker holding it crashed); that takeover counts as a reclaim, and is refused once the row has been
  // reclaimed `maxReclaims` times (the sweeper then stops the job: failExhausted). Null when another delivery holds it, or it is finished.
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {{ leaseMs: number, maxReclaims?: number }} param2
   */
  async claim(orgId, jobId, { leaseMs, maxReclaims = NO_LIMIT }) {
    const claimed = await AiJob.findOneAndUpdate(
      { _id: jobId, orgId, status: 'queued' },
      { $set: { status: 'processing', claimToken: randomUUID() }, $inc: { attempts: 1 } },
      { returnDocument: 'after' }
    );
    if (claimed) return claimed;
    const expired = new Date(Date.now() - leaseMs);
    return AiJob.findOneAndUpdate(
      { _id: jobId, orgId, status: 'processing', updatedAt: { $lt: expired }, reclaims: { $not: { $gte: maxReclaims } } },
      { $set: { claimToken: randomUUID() }, $inc: { attempts: 1, reclaims: 1 } },
      { returnDocument: 'after' }
    );
  },

  // Renews the lease of the claim that holds it: updatedAt moves to now. Null when the token is not the current holder's (the lease was
  // taken over, or the job finished), which tells the worker it has been replaced.
  /** @param {any} orgId @param {any} jobId @param {any} claimToken */
  heartbeat(orgId, jobId, claimToken) {
    if (!isClaimToken(claimToken)) return Promise.resolve(null);
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: 'processing', claimToken }, { $set: { heartbeatAt: new Date() } }, { returnDocument: 'after' });
  },

  // processing -> done, by the claim that holds the lease only.
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {any} result
   * @param {any} claimToken
   */
  complete(orgId, jobId, result, claimToken) {
    if (!isClaimToken(claimToken)) return Promise.resolve(null);
    return AiJob.findOneAndUpdate(
      { _id: jobId, orgId, status: 'processing', claimToken },
      { $set: { status: 'done', result, error: null, lastError: null, claimToken: null } },
      { returnDocument: 'after' }
    );
  },

  // processing -> queued, after a failed attempt that BullMQ will retry, by the claim that holds the lease only. The message
  // is kept in lastError, not `error`, which the API only reports for a final failure.
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {any} errorMessage
   * @param {any} claimToken
   */
  release(orgId, jobId, errorMessage, claimToken) {
    if (!isClaimToken(claimToken)) return Promise.resolve(null);
    return AiJob.findOneAndUpdate(
      { _id: jobId, orgId, status: 'processing', claimToken },
      { $set: { status: 'queued', lastError: errorMessage, claimToken: null } },
      { returnDocument: 'after' }
    );
  },

  // The dead-letter view (D2): this organization's final-failed rows, oldest first, optionally of one type.
  /** @param {*} orgId @param {{ type?: string, limit?: number }} [options] */
  listFailed(orgId, { type, limit = 50 } = {}) {
    /** @type {Record<string, any>} */
    const filter = { orgId, status: 'failed_needs_review' };
    if (type) filter.type = type;
    return AiJob.find(filter).sort({ updatedAt: 1 }).limit(limit).lean();
  },

  // failed_needs_review -> queued, for a deliberate replay (queue/replay.js). Compare-and-set on the failed status, so a row
  // that was already replayed (or finished) is left alone. The attempt counter and the reclaim counter restart: a replay gets a full budget of both.
  /** @param {*} orgId @param {*} jobId */
  requeueFailed(orgId, jobId) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: 'failed_needs_review' }, { $set: { status: 'queued', attempts: 0, reclaims: 0, error: null } }, { returnDocument: 'after' });
  },

  // -> failed_needs_review. With a claim token: the processing row that claim holds. Without one (the job was refused before it was
  // claimed, or could not be enqueued): a row that is still 'queued'. A row that is done or already failed is left alone, and so is a
  // processing row held by another claim: a late failure must never overwrite a result or a newer worker.
  /**
   * @param {any} orgId
   * @param {import("mongoose").Types.ObjectId} jobId
   * @param {string} errorMessage
   * @param {any} [claimToken]
   */
  markFailed(orgId, jobId, errorMessage, claimToken) {
    const withoutToken = claimToken === undefined || claimToken === null;
    if (!withoutToken && !isClaimToken(claimToken)) return Promise.resolve(null);
    /** @type {Record<string, any>} */
    const filter = withoutToken ? { _id: jobId, orgId, status: 'queued' } : { _id: jobId, orgId, status: 'processing', claimToken };
    return AiJob.findOneAndUpdate(filter, { $set: { status: 'failed_needs_review', error: errorMessage, claimToken: null } }, { returnDocument: 'after' });
  },
};

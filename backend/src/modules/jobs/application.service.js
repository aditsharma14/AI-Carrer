const applicationRepository = require('./application.repository');
const jobRepository = require('./job.repository');
const matchingRepository = require('../matching/matching.repository');
const outboxRepository = require('../outbox/outbox.repository');
const transaction = require('../../lib/transaction');
const auditService = require('../audit/audit.service');
const ApiError = require('../../lib/ApiError');
const { allowedNext, canTransition, canWithdraw } = require('./application.transitions');

/**
 * @param {import("mongoose").Document<unknown, {}, { jobId: import("mongoose").Types.ObjectId; candidateUserId: import("mongoose").Types.ObjectId; candidateOrgId: import("mongoose").Types.ObjectId; resumeId: import("mongoose").Types.ObjectId; orgId: import("mongoose").Types.ObjectId; status: "applied" | "screening" | "interviewing" | "offered" | "hired" | "rejected"; statusHistory: import("mongoose").Types.DocumentArray<{ to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }, {}, {}> & { to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }>; } & import("mongoose").DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ jobId: import("mongoose").Types.ObjectId; candidateUserId: import("mongoose").Types.ObjectId; candidateOrgId: import("mongoose").Types.ObjectId; resumeId: import("mongoose").Types.ObjectId; orgId: import("mongoose").Types.ObjectId; status: "applied" | "screening" | "interviewing" | "offered" | "hired" | "rejected"; statusHistory: import("mongoose").Types.DocumentArray<{ to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }, {}, {}> & { to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }>; } & import("mongoose").DefaultTimestampProps & { _id: import("mongoose").Types.ObjectId; } & { __v: number; }, "id"> & import("mongoose").HydratedDocumentOverrides<{ id: string; }>} application
 */
function shapeApplication(application) {
  return {
    id: String(application._id),
    jobId: String(application.jobId),
    status: application.status,
    statusHistory: (application.statusHistory || []).map((/** @type {any} */ entry) => ({
      from: entry.from ?? null,
      to: entry.to,
      by: String(entry.by),
      at: entry.at,
    })),
  };
}

// The recruiter chose a move from a status that is no longer the current one: someone else moved the application first. Nothing is written;
// the answer says where it is now.
/**
 * @param {any} application
 * @param {string | undefined} expectedStatus
 */
function staleMove(application, expectedStatus) {
  return new ApiError(409, 'STALE_EDIT', `This application was moved by someone else after you opened it: it was '${expectedStatus}', it is now '${application.status}'.`, { current: shapeApplication(application) });
}

// Moves one application through the pipeline. The application must belong to the
// recruiter's own organization AND to the job named in the URL: anything else is
// "not found", so a recruiter cannot probe other tenants' or other jobs' ids.
/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} jobId
 * @param {any} applicationId
 * @param {any} toStatus
 * @param {string} [expectedStatus] the status the caller saw; when it is not the current one nothing is changed (409 STALE_EDIT)
 */
async function changeStatus(orgId, actorUserId, jobId, applicationId, toStatus, expectedStatus) {
  const application = await applicationRepository.findByIdScoped(orgId, applicationId);
  if (!application || String(application.jobId) !== String(jobId)) throw ApiError.notFound('Application');

  const from = application.status;
  if (expectedStatus && from !== expectedStatus) throw staleMove(application, expectedStatus);
  if (!canTransition(from, toStatus)) {
    const next = allowedNext(from);
    throw ApiError.conflict(
      next.length
        ? `An application that is '${from}' cannot move to '${toStatus}'. Allowed: ${next.join(', ')}.`
        : `An application that is '${from}' is final and cannot be changed.`
    );
  }

  // Compare-and-set on the status we read: if someone else moved it in between,
  // the update matches nothing and we refuse instead of overwriting their change.
  // The status, its history and the event that tells the candidate commit together (ADR 0039).
  const job = await jobRepository.findByIdScoped(orgId, jobId);
  const updated = await transaction.run(async (session) => {
    const moved = await applicationRepository.transitionStatus(orgId, applicationId, { from, to: toStatus, by: actorUserId }, { session });
    if (moved) {
      await outboxRepository.add(orgId, 'application.status_changed', { applicationId: String(applicationId), jobId: String(jobId), jobTitle: job?.title ?? 'a job', candidateUserId: String(application.candidateUserId), candidateOrgId: String(application.candidateOrgId), status: toStatus, round: /** @type {any} */ (moved).statusHistory.length }, { session });
    }
    return moved;
  });
  if (!updated) {
    const now = expectedStatus ? await applicationRepository.findByIdScoped(orgId, applicationId) : null;
    if (now) throw staleMove(now, expectedStatus);
    throw ApiError.conflict('This application was changed by someone else. Reload and try again.');
  }

  await auditService.record(orgId, actorUserId, 'application.status_changed', {
    targetType: 'Application',
    targetId: /** @type {any} */ (updated)._id,
    metadata: { jobId: String(jobId), from, to: toStatus },
  });

  return shapeApplication(/** @type {any} */ (updated));
}

// ---- the candidate's side (ADR 0038) -----------------------------------------------------------------------------------------------

// What the candidate may see of their own application: the job's title, place and whether it is open, the status, and the history
// WITHOUT who made each move (a recruiter's id is not the candidate's business).
/**
 * @param {any} application
 * @param {any} job
 */
function shapeOwnApplication(application, job) {
  return {
    id: String(application._id),
    jobId: String(application.jobId),
    jobTitle: job?.title ?? 'This job is no longer listed',
    location: job?.location ?? null,
    jobStatus: job?.status ?? null,
    status: application.status,
    canWithdraw: canWithdraw(application.status),
    appliedAt: application.createdAt,
    statusHistory: (application.statusHistory || []).map((/** @type {any} */ entry) => ({ from: entry.from ?? null, to: entry.to, at: entry.at })),
  };
}

/**
 * @param {any} candidateUserId
 * @param {{ cursor?: any, limit?: number }} query
 */
async function listMine(candidateUserId, query) {
  const page = await applicationRepository.listByCandidate(candidateUserId, query);
  const jobIds = [...new Set(page.items.map((/** @type {any} */ a) => String(a.jobId)))];
  const jobs = jobIds.length ? await jobRepository.findSummariesAnyOrg(jobIds) : [];
  const jobById = new Map(jobs.map((/** @type {any} */ j) => [String(j._id), j]));
  return { items: page.items.map((/** @type {any} */ a) => shapeOwnApplication(a, jobById.get(String(a.jobId)))), nextCursor: page.nextCursor };
}

// The candidate withdraws. One transaction: the status and its history, the job's counter, the score that would rank them, and the
// event that tells the recruiter. Anything that is not theirs is "not found"; a final one is a conflict.
/**
 * @param {any} candidateUserId
 * @param {any} applicationId
 */
async function withdraw(candidateUserId, applicationId) {
  const withdrawn = await transaction.run(async (session) => {
    const application = await applicationRepository.withdraw(applicationId, candidateUserId, { session });
    if (!application) return null;
    await jobRepository.decrementApplicantCount(application.orgId, application.jobId, { session });
    await matchingRepository.deleteByApplication(application.orgId, application._id, { session });
    const job = await jobRepository.findByIdScoped(application.orgId, application.jobId);
    if (job) await outboxRepository.add(application.orgId, 'application.withdrawn', { applicationId: String(application._id), jobId: String(application.jobId), recruiterUserId: String(job.createdBy), round: application.statusHistory.length }, { session });
    return application;
  });
  if (!withdrawn) {
    const existing = await applicationRepository.findOwn(applicationId, candidateUserId);
    if (!existing) throw ApiError.notFound('Application');
    throw ApiError.conflict(`An application that is '${existing.status}' cannot be withdrawn.`);
  }
  await auditService.record(withdrawn.orgId, candidateUserId, 'application.withdrawn', { targetType: 'Application', targetId: withdrawn._id, metadata: { jobId: String(withdrawn.jobId) } });
  const job = (await jobRepository.findSummariesAnyOrg([String(withdrawn.jobId)]))[0];
  return shapeOwnApplication(withdrawn, job);
}

module.exports = { changeStatus, shapeApplication, listMine, withdraw };

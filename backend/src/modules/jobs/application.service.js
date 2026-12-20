const applicationRepository = require('./application.repository');
const auditService = require('../audit/audit.service');
const ApiError = require('../../lib/ApiError');
const { allowedNext, canTransition } = require('./application.transitions');

/**
 * @param {import("mongoose").Document<unknown, {}, { jobId: import("mongoose").Types.ObjectId; candidateUserId: import("mongoose").Types.ObjectId; candidateOrgId: import("mongoose").Types.ObjectId; resumeId: import("mongoose").Types.ObjectId; orgId: import("mongoose").Types.ObjectId; status: "applied" | "screening" | "interviewing" | "offered" | "hired" | "rejected"; statusHistory: import("mongoose").Types.DocumentArray<{ to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }, {}, {}> & { to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }>; } & import("mongoose").DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ jobId: import("mongoose").Types.ObjectId; candidateUserId: import("mongoose").Types.ObjectId; candidateOrgId: import("mongoose").Types.ObjectId; resumeId: import("mongoose").Types.ObjectId; orgId: import("mongoose").Types.ObjectId; status: "applied" | "screening" | "interviewing" | "offered" | "hired" | "rejected"; statusHistory: import("mongoose").Types.DocumentArray<{ to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }, {}, {}> & { to: string; by: import("mongoose").Types.ObjectId; at: NativeDate; from?: string | null | undefined; _id?: unknown; }>; } & import("mongoose").DefaultTimestampProps & { _id: import("mongoose").Types.ObjectId; } & { __v: number; }, "id"> & import("mongoose").HydratedDocumentOverrides<{ id: string; }>} application
 */
function shapeApplication(application) {
  return {
    id: String(application._id),
    jobId: String(application.jobId),
    status: application.status,
    statusHistory: (application.statusHistory || []).map((/** @type {{ from: any; to: any; by: any; at: any; }} */ entry) => ({
      from: entry.from ?? null,
      to: entry.to,
      by: String(entry.by),
      at: entry.at,
    })),
  };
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
 */
async function changeStatus(orgId, actorUserId, jobId, applicationId, toStatus) {
  const application = await applicationRepository.findByIdScoped(orgId, applicationId);
  if (!application || String(application.jobId) !== String(jobId)) throw ApiError.notFound('Application');

  const from = application.status;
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
  const updated = await applicationRepository.transitionStatus(orgId, applicationId, { from, to: toStatus, by: actorUserId });
  if (!updated) throw ApiError.conflict('This application was changed by someone else. Reload and try again.');

  await auditService.record(orgId, actorUserId, 'application.status_changed', {
    targetType: 'Application',
    targetId: /** @type {any} */ (updated)._id,
    metadata: { jobId: String(jobId), from, to: toStatus },
  });

  return shapeApplication(/** @type {any} */ (updated));
}

module.exports = { changeStatus, shapeApplication };

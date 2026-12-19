const Application = require('./application.model');
const { cursorFilter, buildPage } = require('../../lib/pagination');

module.exports = {
  /**
   * @param {import("mongoose").Types.ObjectId} orgId
   */
  async create(orgId, { jobId, candidateUserId, candidateOrgId, resumeId }, { session } = {}) {
    const [application] = await Application.create(
      [
        {
          orgId,
          jobId,
          candidateUserId,
          candidateOrgId,
          resumeId,
          statusHistory: [{ from: null, to: 'applied', by: candidateUserId, at: new Date() }],
        },
      ],
      { session }
    );
    return application;
  },

  /**
   * @param {any} jobId
   * @param {any} candidateUserId
   */
  findByJobAndCandidate(jobId, candidateUserId, { session } = {}) {
    // No orgId in this filter by design — a candidate must never be able to
    // apply twice to the same job, and the unique index on
    // (jobId, candidateUserId) is the real enforcement; this lookup just
    // gives the service layer a friendly error instead of a duplicate-key one.
    return Application.findOne({ jobId, candidateUserId }, null, { allowCrossTenant: true, session });
  },

  // True when ANY application, in any organization, still points at this
  // resume. Applications live in the recruiter's tenant, so this is a
  // deliberate cross-tenant read; it returns only a boolean.
  /**
   * @param {any} resumeId
   */
  async existsForResume(resumeId) {
    const found = await Application.findOne({ resumeId }, '_id', { allowCrossTenant: true }).lean();
    return Boolean(found);
  },

  /**
   * @param {any} orgId
   * @param {any} applicationId
   */
  findByIdScoped(orgId, applicationId) {
    return Application.findOne({ _id: applicationId, orgId });
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {any} candidateUserId
   */
  findByJobAndCandidateScoped(orgId, jobId, candidateUserId) {
    return Application.findOne({ orgId, jobId, candidateUserId });
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   */
  async listByJob(orgId, jobId, { cursor, limit = 50 } = {}) {
    const filter = { orgId, jobId, ...cursorFilter(cursor) };
    const docs = await Application.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return buildPage(docs, limit);
  },

  // Deliberately uncapped/unpaginated — unlike every other list method here,
  // this backs a queue processor batch job (jobMatching.processor.js), not a
  // user-facing endpoint. Cursor pagination exists to keep one HTTP response
  // fast; a worker that already needs every application to score them all
  // has no such constraint.
  /**
   * @param {any} orgId
   * @param {any} jobId
   */
  listAllByJob(orgId, jobId) {
    return Application.find({ orgId, jobId }).lean();
  },

  // Same "backs a queue processor, not a user-facing endpoint" exemption as
  // listAllByJob — used by analytics.service.js's org-wide aggregation.
  /**
   * @param {any} orgId
   */
  listAllByOrg(orgId) {
    return Application.find({ orgId }).lean();
  },

  // The applications a recruiter's candidate search may look at: this organization's own
  // (the orgId filter), optionally for one job, newest first, capped so one search cannot
  // load an unbounded pool. Projection only: the ids that lead to the candidate's resume.
  /**
   * @param {any} orgId
   */
  listForSearch(orgId, { jobId, limit = 2000 } = {}) {
    const filter = { orgId };
    if (jobId) filter.jobId = jobId;
    return Application.find(filter, 'jobId candidateUserId candidateOrgId resumeId status createdAt').sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
  },

  // Compare-and-set: only changes the application if it is still in `from`, and
  // appends the history entry in the same write, so the status and its history
  // can never disagree. Returns null when the status had already moved on.
  /**
   * @param {any} orgId
   * @param {any} applicationId
   */
  transitionStatus(orgId, applicationId, { from, to, by }) {
    return Application.findOneAndUpdate(
      { _id: applicationId, orgId, status: from },
      { $set: { status: to }, $push: { statusHistory: { from, to, by, at: new Date() } } },
      { new: true }
    );
  },
};

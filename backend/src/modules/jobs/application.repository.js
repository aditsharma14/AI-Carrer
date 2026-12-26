const Application = require('./application.model');
const { cursorFilter, buildPage } = require('../../lib/pagination');
const { WITHDRAWABLE } = require('./application.transitions');

module.exports = {
  /**
   * @param {import("mongoose").Types.ObjectId} orgId
   * @param {{ jobId?: import("mongoose").Types.ObjectId, candidateUserId?: any, candidateOrgId?: any, resumeId?: any }} param1
   * @param {{ session?: import('mongoose').ClientSession }} param2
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
   * @param {{ session?: any }} param2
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
    // A withdrawn application is not shown to the organization any more (ADR 0038).
    return Application.findOne({ orgId, jobId, candidateUserId, status: { $ne: 'withdrawn' } });
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {{ cursor?: any, limit?: any }} param2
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
    return Application.find({ orgId, jobId, status: { $ne: 'withdrawn' } }).lean(); // a withdrawn candidate is not scored or ranked
  },

  // Of these applications, the ids that have not been withdrawn (as this session sees them).
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {any[]} applicationIds
   * @param {{ session?: any }} options
   */
  async liveIds(orgId, jobId, applicationIds, { session } = {}) {
    const rows = await Application.find({ orgId, jobId, _id: { $in: applicationIds }, status: { $ne: 'withdrawn' } }, '_id', { session }).lean();
    return new Set(rows.map((row) => String(row._id)));
  },

  // The stage of each of these applications (the page of the ranked list); a withdrawn one is left out, as it is from the list itself.
  /**
   * @param {import('mongoose').Types.ObjectId | string} orgId
   * @param {import('mongoose').Types.ObjectId | string} jobId
   * @param {Array<import('mongoose').Types.ObjectId | string>} applicationIds
   */
  async statusesOf(orgId, jobId, applicationIds) {
    const rows = await Application.find({ orgId, jobId, _id: { $in: applicationIds }, status: { $ne: 'withdrawn' } }, 'status').lean();
    return new Map(rows.map((row) => [String(row._id), row.status]));
  },

  // How many applicants nobody has scored yet, all of them (the page shows only some).
  /**
   * @param {import('mongoose').Types.ObjectId | string} orgId
   * @param {import('mongoose').Types.ObjectId | string} jobId
   * @param {import('mongoose').Types.ObjectId[]} scoredIds
   */
  countUnscored(orgId, jobId, scoredIds) {
    return Application.countDocuments({ orgId, jobId, status: { $ne: /** @type {'withdrawn'} */ ('withdrawn') }, _id: { $nin: scoredIds } });
  },

  // One page of the applicants nobody has scored yet, newest first. limit + 1 rows, as in listByJob.
  /**
   * @param {import('mongoose').Types.ObjectId | string} orgId
   * @param {import('mongoose').Types.ObjectId | string} jobId
   * @param {import('mongoose').Types.ObjectId[]} scoredIds applications that have a score: not in this list
   * @param {{ cursor?: string, limit: number }} param3
   */
  async pageUnscored(orgId, jobId, scoredIds, { cursor, limit }) {
    const filter = { orgId, jobId, status: { $ne: /** @type {'withdrawn'} */ ('withdrawn') }, _id: { $nin: scoredIds }, ...cursorFilter(cursor) };
    const docs = await Application.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return buildPage(docs, limit);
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
   * @param {{ jobId?: any, limit: number }} param1
   */
  listForSearch(orgId, { jobId, limit }) {
    const filter = /** @type {any} */ ({ orgId, status: { $ne: 'withdrawn' } });
    if (jobId) /** @type {any} */ (filter).jobId = jobId;
    return Application.find(filter, 'jobId candidateUserId candidateOrgId resumeId status createdAt').sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
  },

  // How many applications a search over this scope could look at (the same filter as listForSearch), to say how many a cap left out.
  /**
   * @param {import('mongoose').Types.ObjectId | string} orgId
   * @param {{ jobId?: import('mongoose').Types.ObjectId | string }} param1
   */
  countForSearch(orgId, { jobId } = {}) {
    return Application.countDocuments({ orgId, status: { $ne: /** @type {'withdrawn'} */ ('withdrawn') }, ...(jobId ? { jobId } : {}) });
  },

  // Compare-and-set: only changes the application if it is still in `from`, and
  // appends the history entry in the same write, so the status and its history
  // can never disagree. Returns null when the status had already moved on.
  /**
   * @param {any} orgId
   * @param {any} applicationId
   * @param {{ from: string, to: any, by: any }} param2
   * @param {{ session?: any }} options
   */
  transitionStatus(orgId, applicationId, { from, to, by }, { session } = {}) {
    return Application.findOneAndUpdate(
      /** @type {any} */ ({ _id: applicationId, orgId, status: from }),
      { $set: { status: to }, $push: { statusHistory: { from, to, by, at: new Date() } } },
      { returnDocument: 'after', session }
    );
  },

  // ---- the candidate's own applications (ADR 0038) --------------------------------------------------------------------------------
  // They live in the employer's organization, so these reads and writes are cross-tenant on purpose and narrow: every filter holds the
  // candidate's own user id, so nobody can reach anyone else's row through them.

  // A page of the candidate's applications across every organization, newest first.
  /**
   * @param {any} candidateUserId
   * @param {{ cursor?: any, limit?: number }} param1
   */
  async listByCandidate(candidateUserId, { cursor, limit = 20 } = {}) {
    const filter = { candidateUserId, ...cursorFilter(cursor) };
    const docs = await Application.find(filter, null, { allowCrossTenant: true }).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return buildPage(docs, limit);
  },

  // One of the candidate's own applications, whatever its status; null when it is not theirs.
  /**
   * @param {any} applicationId
   * @param {any} candidateUserId
   */
  findOwn(applicationId, candidateUserId) {
    return Application.findOne({ _id: applicationId, candidateUserId }, null, { allowCrossTenant: true }).lean();
  },

  // The candidate leaves: status -> withdrawn from any stage that is not final, with the history entry, in ONE atomic write (an update
  // pipeline, so `from` is the status the row really had). Null when it was not theirs or was already final.
  /**
   * @param {any} applicationId
   * @param {any} candidateUserId
   * @param {{ session?: any }} options
   */
  withdraw(applicationId, candidateUserId, { session } = {}) {
    return Application.findOneAndUpdate(
      /** @type {any} */ ({ _id: applicationId, candidateUserId, status: { $in: WITHDRAWABLE } }),
      [
        {
          $set: {
            statusHistory: { $concatArrays: ['$statusHistory', [{ from: '$status', to: 'withdrawn', by: candidateUserId, at: '$$NOW' }]] },
            status: 'withdrawn',
          },
        },
      ],
      { returnDocument: 'after', session, allowCrossTenant: true, updatePipeline: true }
    );
  },

  // Applying again after a withdrawal: the same application, back to `applied`, on the resume they have now. Once: of two requests at
  // once, one gets the row.
  /**
   * @param {any} applicationId
   * @param {any} candidateUserId
   * @param {any} resumeId
   * @param {{ session?: any }} options
   */
  reopen(applicationId, candidateUserId, resumeId, { session } = {}) {
    return Application.findOneAndUpdate(
      /** @type {any} */ ({ _id: applicationId, candidateUserId, status: 'withdrawn' }),
      { $set: { status: 'applied', resumeId }, $push: { statusHistory: { from: 'withdrawn', to: 'applied', by: candidateUserId, at: new Date() } } },
      { returnDocument: 'after', session, allowCrossTenant: true }
    );
  },
};

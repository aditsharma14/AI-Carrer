const Job = require('./job.model');
const { titleSearchFilter } = require('../../lib/search');
const { cursorFilter, buildPage } = require('../../lib/pagination');

const LIST_PROJECTION = 'title location employmentType status applicantCount contentRev createdAt';
// The fields that make up the job's text: writing any of them moves contentRev.
const CONTENT_FIELDS = ['title', 'location', 'employmentType', 'description'];

module.exports = {
  // `status` is passed through: the validator accepts it and the job form offers it,
  // but it used to be dropped here, so every job was created as a draft even when
  // the recruiter chose "open", and no candidate could ever see or apply to it.
  // Left undefined, the schema default ('draft') applies.
  /**
   * @param {any} orgId
   * @param {any} createdBy
   * @param {{ title: any, location: any, employmentType: any, description: any, skills: string[], status: any }} param2
   */
  createJob(orgId, createdBy, { title, location, employmentType, description, skills, status }) {
    return Job.create({ orgId, createdBy, title, location, employmentType, description, status, requirements: { skills } });
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   */
  findByIdScoped(orgId, jobId) {
    return Job.findOne({ _id: jobId, orgId });
  },

  // The one job lookup that doesn't know the caller's org ahead of time —
  // used by the seeker-facing match/apply flow, where a job's orgId comes
  // from the job document itself rather than from req.tenant. See
  // application.model.js's header comment for why this is a deliberate,
  // narrow exception rather than a tenant-isolation gap.
  /**
   * @param {any} jobId
   */
  findOpenByIdAnyOrg(jobId) {
    return Job.findOne({ _id: jobId, status: 'open' }, null, { allowCrossTenant: true });
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {Record<string, any>} updates plain fields to set (never operators)
   * @param {{ expectedStatus?: string, expectedContentRev?: number }} [options] when given, the write applies only while the job still has this status / text revision
   */
  updateJob(orgId, jobId, updates, { expectedStatus, expectedContentRev } = {}) {
    const filter = /** @type {any} */ ({ _id: jobId, orgId });
    if (expectedStatus) filter.status = expectedStatus;
    // 0 also matches a job saved before the field existed ({ $in: [0, null] } matches a missing field; { contentRev: 0 } does not).
    if (expectedContentRev !== undefined) filter.contentRev = expectedContentRev === 0 ? { $in: [0, null] } : expectedContentRev;
    // The revision moves only when the text is written, never for a status change.
    const writesText = CONTENT_FIELDS.some((field) => field in updates);
    return Job.findOneAndUpdate(filter, writesText ? { $set: updates, $inc: { contentRev: 1 } } : { $set: updates }, { returnDocument: 'after' });
  },

  /**
   * @param {any} orgId
   * @param {{ cursor?: any, status?: any, search?: any, limit?: any }} param1
   */
  async listByOrg(orgId, { cursor, status, search, limit = 20 } = {}) {
    const filter = { orgId, ...cursorFilter(cursor) };
    if (status) /** @type {any} */ (filter).status = status;
    if (search) /** @type {any} */ (filter).title = titleSearchFilter(search);

    const docs = await Job.find(filter, LIST_PROJECTION).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return buildPage(docs, limit);
  },

  // Cross-org by design — open job postings are semi-public listings, not
  // private recruiter data. Filtering to status:'open' is what keeps this
  // narrow: drafts and closed jobs from other orgs are never exposed here.
  // No LIST_PROJECTION here, unlike listByOrg() — matching.service.js needs
  // the full description + requirements.skills to score each job, not just
  // the summary fields a plain UI list view would need.
  /**
   * @param {{ cursor?: any, search?: any, limit?: any }} param0
   */
  async listOpenAcrossOrgs({ cursor, search, limit = 20 } = {}) {
    const filter = { status: 'open', ...cursorFilter(cursor) };
    if (search) /** @type {any} */ (filter).title = titleSearchFilter(search);

    const docs = await Job.find(/** @type {any} */ (filter), null, { allowCrossTenant: true })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    return buildPage(docs, limit);
  },

  /**
   * @param {import("mongoose").Types.ObjectId} orgId
   * @param {any} jobId
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  incrementApplicantCount(orgId, jobId, { session } = {}) {
    return Job.findOneAndUpdate({ _id: jobId, orgId }, { $inc: { applicantCount: 1 } }, { session });
  },

  // Writes the job's own document, for one reason: a transaction that does so conflicts with every other transaction that moves this job's
  // applicant counter (an application, a withdrawal), so the two cannot both commit on a stale view of who has applied (ADR 0038).
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  lockApplicants(orgId, jobId, { session } = {}) {
    return Job.findOneAndUpdate({ _id: jobId, orgId }, { $set: { updatedAt: new Date() } }, { session, timestamps: false });
  },

  // Moves the counter down when a candidate withdraws (never below zero), in the same transaction as the application.
  /**
   * @param {import("mongoose").Types.ObjectId} orgId
   * @param {any} jobId
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  decrementApplicantCount(orgId, jobId, { session } = {}) {
    return Job.findOneAndUpdate(/** @type {any} */ ({ _id: jobId, orgId, applicantCount: { $gt: 0 } }), { $inc: { applicantCount: -1 } }, { session });
  },

  // The few facts a candidate's application list shows about its job: title, place and whether it is still open. Cross-tenant by design
  // (the job is in the employer's organization) and keyed by ids the candidate's own applications name.
  /**
   * @param {any[]} jobIds
   */
  findSummariesAnyOrg(jobIds) {
    return Job.find({ _id: { $in: jobIds } }, 'title location status', { allowCrossTenant: true }).lean();
  },

  // Cheap count, used by analytics.service.js — no reason to pull full
  // documents just to report a number on a dashboard card.
  /**
   * @param {any} orgId
   * @param {string} status
   */
  countByOrgAndStatus(orgId, status) {
    return Job.countDocuments(/** @type {any} */ ({ orgId, status }));
  },
};

const Resume = require('./resume.model');
const ResumeVersion = require('./resumeVersion.model');
const { cursorFilter, buildPage } = require('../../lib/pagination');

// List-summary projection — the list page never needs structuredData/rawText,
// only enough to render a card (see docs/ARCHITECTURE.md §4.4: "list views
// project only summary fields, never pull big content blobs for list rendering").
const LIST_PROJECTION = 'title status source createdAt updatedAt';

module.exports = {
  // The write methods take an optional { session } last so a service can group
  // them in one transaction (lib/transaction.js).
  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {{ title?: any, source?: string, status?: string }} param2
   * @param {{ session?: import('mongoose').ClientSession }} param3
   */
  async createResume(orgId, userId, { title, source, status }, { session } = {}) {
    const [resume] = await Resume.create(/** @type {any} */ ([{ orgId, userId, title, source, status }]), { session });
    return resume;
  },

  /**
   * @param {any} orgId
   * @param {import("mongoose").Types.ObjectId} resumeId
   * @param {{ rawText?: null, structuredData?: { summary?: any; skills?: any; experience?: any; education?: any; } | { [x: string]: any; }, security?: any, sourceAiJobId?: any }} param2
   * @param {{ session?: import('mongoose').ClientSession }} param3
   */
  async createVersion(orgId, resumeId, { rawText, structuredData, security, sourceAiJobId }, { session } = {}) {
    const [version] = await ResumeVersion.create([{ orgId, resumeId, rawText, structuredData, security, sourceAiJobId }], { session });
    return version;
  },

  /**
   * @param {any} orgId
   * @param {any} resumeId
   * @param {any} aiJobId
   */
  findVersionBySourceAiJob(orgId, resumeId, aiJobId) {
    return ResumeVersion.findOne({ orgId, resumeId, sourceAiJobId: aiJobId });
  },

  /**
   * @param {any} orgId
   * @param {import("mongoose").Types.ObjectId} resumeId
   * @param {import("mongoose").Types.ObjectId} versionId
   * @param {string} status
   * @param {{ session?: import('mongoose').ClientSession }} param4
   */
  setCurrentVersion(orgId, resumeId, versionId, status, { session } = {}) {
    return Resume.findOneAndUpdate({ _id: resumeId, orgId }, { currentVersionId: versionId, status }, { returnDocument: 'after', session });
  },

  /**
   * @param {any} orgId
   * @param {any} resumeId
   * @param {any} title
   * @param {{ session?: import('mongoose').ClientSession }} param3
   */
  updateTitle(orgId, resumeId, title, { session } = {}) {
    return Resume.findOneAndUpdate({ _id: resumeId, orgId }, { title }, { returnDocument: 'after', session });
  },

  /**
   * @param {any} orgId
   * @param {any} resumeId
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  deleteResume(orgId, resumeId, { session } = {}) {
    return Resume.deleteOne({ _id: resumeId, orgId }, { session });
  },

  /**
   * @param {any} orgId
   * @param {any} resumeId
   */
  async findVersionIdsByResume(orgId, resumeId) {
    const rows = await ResumeVersion.find({ orgId, resumeId }, '_id').lean();
    return rows.map((row) => row._id);
  },

  /**
   * @param {any} orgId
   * @param {any} resumeId
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  deleteVersionsByResume(orgId, resumeId, { session } = {}) {
    return ResumeVersion.deleteMany({ orgId, resumeId }, { session });
  },

  /**
   * @param {any} orgId
   * @param {any} resumeId
   */
  markFailed(orgId, resumeId) {
    return Resume.findOneAndUpdate({ _id: resumeId, orgId }, { status: 'failed_needs_review' });
  },

  // The version is joined with the same tenant `match` as the resume itself.
  // ResumeVersion is tenant-scoped, so an unmatched populate is refused by the
  // tenant plugin (TEN-02), and the match also means a version belonging to
  // another tenant can never be joined in, even by a corrupted id.
  /**
   * @param {import("mongoose").Types.ObjectId} orgId
   * @param {import("mongoose").Types.ObjectId} resumeId
   */
  findByIdScoped(orgId, resumeId) {
    return Resume.findOne({ _id: resumeId, orgId }).populate({ path: 'currentVersionId', match: { orgId } });
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {{ cursor?: any, limit?: number }} param2
   */
  async listByOrgUser(orgId, userId, { cursor, limit = 20 } = {}) {
    const filter = { orgId, userId, ...cursorFilter(cursor) };
    // .lean() — this is a read-only list view, no need to hydrate full
    // Mongoose documents just to JSON.stringify them back out.
    const docs = await Resume.find(filter, LIST_PROJECTION).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return buildPage(docs, limit);
  },

  // The current version of each (resume, owning organization) pair, read ACROSS tenants.
  // Only for the recruiter candidate search: a candidate's resume lives in the candidate's
  // own organization, and the pairs come from this recruiter's applications (each
  // application stores candidateOrgId), never from user input. Each pair keeps its own orgId
  // in the filter, so a resume id paired with the wrong organization matches nothing.
  /**
   * @param {{ resumeId: any; orgId: any; }[]} pairs
   */
  async findCurrentVersionRefs(pairs) {
    if (pairs.length === 0) return [];
    /**
     * @param {{ resumeId: any, orgId: any }} param0
     */
    const rows = await Resume.find({ $or: pairs.map(({ resumeId, orgId }) => ({ _id: resumeId, orgId })) }, 'orgId userId currentVersionId', { allowCrossTenant: true }).lean();
    return rows.filter((row) => row.currentVersionId);
  },

  // The text and structure of specific versions, across tenants, each paired with the
  // organization that owns it (same restriction as findCurrentVersionRefs).
  /**
   * @param {{ versionId: any; orgId: any; }[]} pairs
   */
  async findVersionsForSearch(pairs) {
    if (pairs.length === 0) return [];
    /**
     * @param {{ versionId: any, orgId: any }} param0
     */
    return ResumeVersion.find({ $or: pairs.map(({ versionId, orgId }) => ({ _id: versionId, orgId })) }, 'orgId resumeId rawText structuredData security', { allowCrossTenant: true }).lean();
  },

  /**
   * @param {any} orgId
   * @param {any} versionId
   */
  findVersionByIdScoped(orgId, versionId) {
    return ResumeVersion.findOne({ _id: versionId, orgId });
  },

  /**
   * @param {any} orgId
   * @param {any} versionId
   * @param {unknown} atsScoreData
   */
  updateVersionAtsScore(orgId, versionId, atsScoreData) {
    return ResumeVersion.findOneAndUpdate(
      { _id: versionId, orgId },
      { latestAtsScore: { .../** @type {any} */ (atsScoreData), computedAt: new Date() } },
      { returnDocument: 'after' }
    );
  },

  // Powers the "latest ATS score" dashboard widget — across all of this
  // user's resumes, whichever version was scored most recently.
  /**
   * @param {any} orgId
   * @param {any} userId
   */
  async findLatestAtsScoreForUser(orgId, userId) {
    const resumeIds = await Resume.find({ orgId, userId }).distinct('_id');
    if (resumeIds.length === 0) return null;

    return ResumeVersion.findOne({ orgId, resumeId: { $in: resumeIds }, 'latestAtsScore.computedAt': { $ne: null } })
      .sort({ 'latestAtsScore.computedAt': -1 })
      .select('resumeId latestAtsScore');
  },
};

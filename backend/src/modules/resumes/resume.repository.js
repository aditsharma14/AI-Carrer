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
  async createResume(orgId, userId, { title, source, status }, { session } = {}) {
    const [resume] = await Resume.create([{ orgId, userId, title, source, status }], { session });
    return resume;
  },

  async createVersion(orgId, resumeId, { rawText, structuredData, security, sourceAiJobId }, { session } = {}) {
    const [version] = await ResumeVersion.create([{ orgId, resumeId, rawText, structuredData, security, sourceAiJobId }], { session });
    return version;
  },

  findVersionBySourceAiJob(orgId, resumeId, aiJobId) {
    return ResumeVersion.findOne({ orgId, resumeId, sourceAiJobId: aiJobId });
  },

  setCurrentVersion(orgId, resumeId, versionId, status, { session } = {}) {
    return Resume.findOneAndUpdate({ _id: resumeId, orgId }, { currentVersionId: versionId, status }, { new: true, session });
  },

  updateTitle(orgId, resumeId, title, { session } = {}) {
    return Resume.findOneAndUpdate({ _id: resumeId, orgId }, { title }, { new: true, session });
  },

  deleteResume(orgId, resumeId, { session } = {}) {
    return Resume.deleteOne({ _id: resumeId, orgId }, { session });
  },

  async findVersionIdsByResume(orgId, resumeId) {
    const rows = await ResumeVersion.find({ orgId, resumeId }, '_id').lean();
    return rows.map((row) => row._id);
  },

  deleteVersionsByResume(orgId, resumeId, { session } = {}) {
    return ResumeVersion.deleteMany({ orgId, resumeId }, { session });
  },

  markFailed(orgId, resumeId) {
    return Resume.findOneAndUpdate({ _id: resumeId, orgId }, { status: 'failed_needs_review' });
  },

  // The version is joined with the same tenant `match` as the resume itself.
  // ResumeVersion is tenant-scoped, so an unmatched populate is refused by the
  // tenant plugin (TEN-02), and the match also means a version belonging to
  // another tenant can never be joined in, even by a corrupted id.
  findByIdScoped(orgId, resumeId) {
    return Resume.findOne({ _id: resumeId, orgId }).populate({ path: 'currentVersionId', match: { orgId } });
  },

  async listByOrgUser(orgId, userId, { cursor, limit = 20 } = {}) {
    const filter = { orgId, userId, ...cursorFilter(cursor) };
    // .lean() — this is a read-only list view, no need to hydrate full
    // Mongoose documents just to JSON.stringify them back out.
    const docs = await Resume.find(filter, LIST_PROJECTION).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return buildPage(docs, limit);
  },

  findVersionByIdScoped(orgId, versionId) {
    return ResumeVersion.findOne({ _id: versionId, orgId });
  },

  updateVersionAtsScore(orgId, versionId, atsScoreData) {
    return ResumeVersion.findOneAndUpdate(
      { _id: versionId, orgId },
      { latestAtsScore: { ...atsScoreData, computedAt: new Date() } },
      { new: true }
    );
  },

  // Powers the "latest ATS score" dashboard widget — across all of this
  // user's resumes, whichever version was scored most recently.
  async findLatestAtsScoreForUser(orgId, userId) {
    const resumeIds = await Resume.find({ orgId, userId }).distinct('_id');
    if (resumeIds.length === 0) return null;

    return ResumeVersion.findOne({ orgId, resumeId: { $in: resumeIds }, 'latestAtsScore.computedAt': { $ne: null } })
      .sort({ 'latestAtsScore.computedAt': -1 })
      .select('resumeId latestAtsScore');
  },
};

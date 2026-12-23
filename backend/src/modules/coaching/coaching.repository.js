const CoachingSession = require('./coachingSession.model');
const SkillGapReport = require('./skillGapReport.model');
const CoachingGoal = require('./coachingGoal.model');

module.exports = {
  /**
   * @param {any} orgId
   * @param {any} userId
   */
  createSession(orgId, userId) {
    return CoachingSession.create({ orgId, userId, messages: [] });
  },

  /**
   * @param {any} orgId
   * @param {any} sessionId
   */
  findSessionScoped(orgId, sessionId) {
    return CoachingSession.findOne({ _id: sessionId, orgId });
  },

  /**
   * @param {any} orgId
   * @param {any} sessionId
   * @param {{ role: string; text: any; }} message
   */
  appendMessage(orgId, sessionId, message) {
    return CoachingSession.findOneAndUpdate(
      { _id: sessionId, orgId },
      { $push: { messages: message } },
      { returnDocument: 'after' }
    );
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   */
  listSessionsByUser(orgId, userId) {
    return CoachingSession.find({ orgId, userId }).sort({ createdAt: -1 }).select('createdAt messages');
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {{ title: any, why: any }} param2
   */
  createGoal(orgId, userId, { title, why }) {
    return CoachingGoal.create({ orgId, userId, title, why: why ?? null });
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   */
  listGoalsByUser(orgId, userId) {
    return CoachingGoal.find({ orgId, userId }).sort({ createdAt: -1 });
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {Partial<{ orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; targetRole: string; gaps: import("mongoose").Types.DocumentArray<{ skill?: string | null | undefined; priority?: "high" | "medium" | "low" | null | undefined; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { skill?: string | null | undefined; priority?: "high" | "medium" | "low" | null | undefined; }, {}, {}> & { skill?: string | null | undefined; priority?: "high" | "medium" | "low" | null | undefined; }>; strengths: string[]; explanation?: string | null | undefined; } & import("mongoose").DefaultTimestampProps>} data
   */
  createSkillGapReport(orgId, userId, data) {
    return SkillGapReport.create({ orgId, userId, ...data });
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   */
  findLatestSkillGapReportForUser(orgId, userId) {
    return SkillGapReport.findOne({ orgId, userId }).sort({ createdAt: -1 });
  },

  /**
   * @param {any} orgId
   * @param {any} reportId
   */
  findSkillGapReportByIdScoped(orgId, reportId) {
    return SkillGapReport.findOne({ _id: reportId, orgId });
  },
};

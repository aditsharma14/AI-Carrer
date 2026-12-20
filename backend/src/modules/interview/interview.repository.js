const InterviewSet = require('./interviewSet.model');
const MockInterviewSession = require('./mockInterviewSession.model');
const { cursorFilter, buildPage } = require('../../lib/pagination');

module.exports = {
  /**
   * @param {any} orgId
   * @param {any} createdBy
   * @param {{ targetRole: any, jobId: any, type: any, questions: any, sourceAiJobId: any }} param2
   */
  createInterviewSet(orgId, createdBy, { targetRole, jobId, type, questions, sourceAiJobId }) {
    return InterviewSet.create({ orgId, createdBy, targetRole, jobId: jobId || null, type, questions, sourceAiJobId });
  },

  /**
   * @param {any} orgId
   * @param {any} aiJobId
   */
  findSetBySourceAiJob(orgId, aiJobId) {
    return InterviewSet.findOne({ orgId, sourceAiJobId: aiJobId });
  },

  /**
   * @param {any} orgId
   * @param {import("mongoose").Types.ObjectId} interviewSetId
   */
  findSetByIdScoped(orgId, interviewSetId) {
    return InterviewSet.findOne({ _id: interviewSetId, orgId });
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {{ interviewSetId: ObjectId, targetRole: string, transcript: { role: string; text: string; }[], totalQuestions: number }} param2
   */
  createSession(orgId, userId, { interviewSetId, targetRole, transcript, totalQuestions }) {
    return MockInterviewSession.create({ orgId, userId, interviewSetId, targetRole, transcript, totalQuestions });
  },

  /**
   * @param {any} orgId
   * @param {any} sessionId
   */
  findSessionByIdScoped(orgId, sessionId) {
    return MockInterviewSession.findOne({ _id: sessionId, orgId });
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {{ cursor?: any, limit?: any }} param2
   */
  async listSessionsByUser(orgId, userId, { cursor, limit = 20 } = {}) {
    const filter = { orgId, userId, ...cursorFilter(cursor) };
    const docs = await MockInterviewSession.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean();
    return buildPage(docs, limit);
  },

  /**
   * @param {any} orgId
   * @param {any} sessionId
   * @param {{ transcript: ((Subdocument<ObjectId, unknown, { text: string; role: "user" | "assistant"; }, {}, {}> & { text: string; role: "user" | "assistant"; }) | { role: string; text: any; })[], currentQuestionIndex: number }} param2
   */
  updateSessionProgress(orgId, sessionId, { transcript, currentQuestionIndex }) {
    return MockInterviewSession.findOneAndUpdate(
      { _id: sessionId, orgId },
      { transcript, currentQuestionIndex },
      { new: true }
    );
  },

  /**
   * @param {any} orgId
   * @param {any} sessionId
   * @param {{ transcript: ((Subdocument<ObjectId, unknown, { text: string; role: "user" | "assistant"; }, {}, {}> & { text: string; role: "user" | "assistant"; }) | { role: string; text: any; })[], feedback: any }} param2
   */
  completeSession(orgId, sessionId, { transcript, feedback }) {
    return MockInterviewSession.findOneAndUpdate(
      { _id: sessionId, orgId },
      { transcript, feedback, status: 'completed' },
      { new: true }
    );
  },
};

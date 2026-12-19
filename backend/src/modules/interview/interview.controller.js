const interviewService = require('./interview.service');

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; body: { targetRole: any; jobId: any; type: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { interviewSetId: string; questions: import("mongoose").Types.DocumentArray<{ question: string; rationale: string; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { question: string; rationale: string; }, {}, {}> & { question: string; rationale: string; }>; }): void; new (): any; }; }; }} res
 */
async function generate(req, res) {
  const result = await interviewService.generateQuestions(req.tenant.id, req.user.id, req.body);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; query: any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { items: any; nextCursor: string | null; }): void; new (): any; }; }; }} res
 */
async function listMockSessions(req, res) {
  const result = await interviewService.listSessions(req.tenant.id, req.user.id, req.query);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; body: { interviewSetId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; targetRole: any; status: any; transcript: any; totalQuestions: any; createdAt: any; feedback: any; }): void; new (): any; }; }; }} res
 */
async function startMockSession(req, res) {
  const session = await interviewService.startMockSession(req.tenant.id, req.user.id, req.body.interviewSetId);
  res.status(201).json(session);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { sessionId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; targetRole: any; status: any; transcript: any; totalQuestions: any; createdAt: any; feedback: any; }): void; new (): any; }; }; }} res
 */
async function getMockSession(req, res) {
  const session = await interviewService.getSession(req.tenant.id, req.user.id, req.params.sessionId);
  res.status(200).json(session);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { sessionId: any; }; body: { answer: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; targetRole: any; status: any; transcript: any; totalQuestions: any; createdAt: any; feedback: any; }): void; new (): any; }; }; }} res
 */
async function respond(req, res) {
  const session = await interviewService.respondToSession(req.tenant.id, req.user.id, req.params.sessionId, req.body.answer);
  res.status(200).json(session);
}

module.exports = { generate, listMockSessions, startMockSession, getMockSession, respond };

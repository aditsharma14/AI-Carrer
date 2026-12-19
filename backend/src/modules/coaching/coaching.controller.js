const coachingService = require('./coaching.service');

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; createdAt: NativeDate; messages: never[]; }): void; new (): any; }; }; }} res
 */
async function createSession(req, res) {
  const session = await coachingService.createSession(req.tenant.id, req.user.id);
  res.status(201).json(session);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; createdAt: NativeDate; messageCount: number; }[]): void; new (): any; }; }; }} res
 */
async function listSessions(req, res) {
  const sessions = await coachingService.listSessions(req.tenant.id, req.user.id);
  res.status(200).json(sessions);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { sessionId: any; }; body: { message: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { message: any; sessionId: string; cached: boolean; } | { pendingRun?: { runId: any; tool: any; description: any; } | undefined; message: any; sessionId: string; cached?: undefined; }): void; new (): any; }; }; }} res
 */
async function sendMessage(req, res) {
  const result = await coachingService.sendMessage(req.tenant.id, req.user.id, req.params.sessionId, req.body.message);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: any; user: any; params: any; body: any; }} req
 * @param {any} res
 */
async function streamMessage(req, res) {
  const { pipeSse } = require('../../ai/client/sseStream');
  const { tenant, user, params, body } = req;
  await pipeSse(res, (/** @type {any} */ signal) => coachingService.streamMessage(tenant.id, user.id, params.sessionId, body.message, signal));
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; query: { targetRole: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { targetRole: any; gaps: { skill: any; priority: string; }[]; strengths: any[]; explanation: any; }): void; new (): any; }; }; }} res
 */
async function getSkillGap(req, res) {
  const result = await coachingService.requestSkillGap(req.tenant.id, req.user.id, req.query.targetRole);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { targetRole: string; gaps: import("mongoose").Types.DocumentArray<{ skill?: string | null | undefined; priority?: "high" | "low" | "medium" | null | undefined; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { skill?: string | null | undefined; priority?: "high" | "low" | "medium" | null | undefined; }, {}, {}> & { skill?: string | null | undefined; priority?: "high" | "low" | "medium" | null | undefined; }>; strengths: string[]; explanation: string | null | undefined; } | null): void; new (): any; }; }; }} res
 */
async function getLatestSkillGap(req, res) {
  const result = await coachingService.getLatestSkillGap(req.tenant.id, req.user.id);
  res.status(200).json(result);
}

module.exports = { createSession, listSessions, sendMessage, streamMessage, getSkillGap, getLatestSkillGap };

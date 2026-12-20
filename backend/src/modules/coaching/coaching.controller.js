const coachingService = require('./coaching.service');

/**
 * @param {any} req
 * @param {any} res
 */
async function createSession(req, res) {
  const session = await coachingService.createSession(req.tenant.id, req.user.id);
  res.status(201).json(session);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function listSessions(req, res) {
  const sessions = await coachingService.listSessions(req.tenant.id, req.user.id);
  res.status(200).json(sessions);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function sendMessage(req, res) {
  const result = await coachingService.sendMessage(req.tenant.id, req.user.id, req.params.sessionId, req.body.message);
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function streamMessage(req, res) {
  const { pipeSse } = require('../../ai/client/sseStream');
  const { tenant, user, params, body } = req;
  await pipeSse(res, (/** @type {any} */ signal) => coachingService.streamMessage(tenant.id, user.id, params.sessionId, body.message, signal));
}

/**
 * @param {any} req
 * @param {any} res
 */
async function getSkillGap(req, res) {
  const result = await coachingService.requestSkillGap(req.tenant.id, req.user.id, req.query.targetRole);
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function getLatestSkillGap(req, res) {
  const result = await coachingService.getLatestSkillGap(req.tenant.id, req.user.id);
  res.status(200).json(result);
}

module.exports = { createSession, listSessions, sendMessage, streamMessage, getSkillGap, getLatestSkillGap };

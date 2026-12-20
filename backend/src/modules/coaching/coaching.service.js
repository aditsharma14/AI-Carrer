const coachingRepository = require('./coaching.repository');
const resumeRepository = require('../resumes/resume.repository');
const ApiError = require('../../lib/ApiError');
const careerCoachAgent = require('../../ai/agents/careerCoachAgent');
const aiClient = require('../../ai/client/aiClient');
const metrics = require('../../lib/metrics');
const flags = require('../../lib/flags');
const { groundReply } = require('../../ai/security/citations');
const { createSemanticCache } = require('../../ai/cache/semanticCache');
const skillGapAnalyzerService = require('../../ai/services/skillGapAnalyzer.service');

// Semantic cache for the coach (task 4). Scope = tenant + user, so a hit never crosses tenants or users. Only a turn that
// answered directly is stored: a paused run (awaiting approval) is never cached, and a cached reply is only reused for a
// first-turn-in-session-style question when the history is empty, because a reply depends on the conversation so far.
// Threshold 0.98: with the stub embedder only (near-)identical text hits; with a real model, paraphrases do.
const coachCache = createSemanticCache({ embed: (/** @type {any} */ t) => aiClient.embed(t, { inputType: 'query' }), threshold: 0.98 });
const cacheScope = (/** @type {any} */ orgId, /** @type {any} */ userId) => `${orgId}:${userId}`;

/**
 * @param {any} orgId
 * @param {any} userId
 */
async function createSession(orgId, userId) {
  const session = await coachingRepository.createSession(orgId, userId);
  return { id: String(session._id), createdAt: session.createdAt, messages: [] };
}

/**
 * @param {any} orgId
 * @param {any} userId
 */
async function listSessions(orgId, userId) {
  const sessions = await coachingRepository.listSessionsByUser(orgId, userId);
  return sessions.map((s) => ({ id: String(s._id), createdAt: s.createdAt, messageCount: s.messages.length }));
}

// Synchronous, like Resume Review — one conversational turn is cheap enough
// not to need the async-job round trip. A real provider streaming tokens
// over SSE (the full architecture's design, §13) would replace the single
// awaited call below without changing anything else in this function.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} sessionId
 * @param {any} message
 */
async function sendMessage(orgId, userId, sessionId, message) {
  const session = await coachingRepository.findSessionScoped(orgId, sessionId);
  if (!session || String(session.userId) !== String(userId)) throw ApiError.notFound('Coaching session');

  await coachingRepository.appendMessage(orgId, sessionId, { role: 'user', text: message });

  const history = session.messages.map((m) => ({ role: m.role, text: m.text }));
  const cacheable = history.length === 0 && flags.isEnabled('coachSemanticCache', { orgId }); // kill switch: FEATURE_FLAGS
  let lookup = null;
  if (cacheable) {
    try {
      lookup = await coachCache.get(cacheScope(orgId, userId), message);
    } catch {
      lookup = null; // the cache only saves money; it is never the reason a turn fails
    }
    if (lookup) metrics.observeSemanticCache({ feature: 'coach', hit: lookup.hit });
    if (lookup?.hit) {
      const updated = await coachingRepository.appendMessage(orgId, sessionId, { role: 'assistant', text: lookup.value });
      return { message: lookup.value, sessionId: String(/** @type {any} */ (updated)._id), cached: true };
    }
  }
  const run = await careerCoachAgent.converseDetailed({ orgId, userId, message, history, sessionId });
  const pending = run.status === 'awaiting_approval' ? run.pending : null;
  // A paused run has no reply yet: the assistant says what it is asking permission for, and the client shows approve and reject
  // (POST /agent-runs/:id/decision). Nothing has been saved at this point.
  // A reply that cites background not retrieved this turn is fabricated: it is replaced by an abstention (and never cached).
  const grounded = pending ? null : flags.isEnabled('coachGrounding', { orgId }) ? groundReply(run.reply, run.retrieved || []) : { reply: run.reply, abstained: false };
  const reply = pending ? `I can do this for you, if you approve: ${pending.description}` : /** @type {any} */ (grounded).reply;

  const updated = await coachingRepository.appendMessage(orgId, sessionId, { role: 'assistant', text: reply });
  if (cacheable && !pending && run.reply && !/** @type {any} */ (grounded).abstained && !run.degraded && lookup?.vector) await coachCache.set(cacheScope(orgId, userId), message, reply, lookup.vector).catch(() => {});
  return {
    message: reply,
    sessionId: String(/** @type {any} */ (updated)._id),
    ...(pending ? { pendingRun: { runId: run.runId, tool: pending.tool, description: pending.description } } : {}),
  };
}

/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} targetRole
 */
async function requestSkillGap(orgId, userId, targetRole) {
  const { items } = await resumeRepository.listByOrgUser(orgId, userId, { limit: 1 });
  if (!items[0]) throw ApiError.badRequest('Upload a resume before running a skill gap analysis');

  const resume = await resumeRepository.findByIdScoped(orgId, items[0]._id);
  const resumeSkills = /** @type {any} */ (/** @type {any} */ (resume).currentVersionId)?.structuredData.skills || [];

  const result = await skillGapAnalyzerService.analyzeSkillGap({ resumeSkills, targetRole });
  await coachingRepository.createSkillGapReport(orgId, userId, /** @type {any} */ (result));
  return result;
}

/**
 * @param {any} orgId
 * @param {any} userId
 */
async function getLatestSkillGap(orgId, userId) {
  const report = await coachingRepository.findLatestSkillGapReportForUser(orgId, userId);
  if (!report) return null;
  return { targetRole: report.targetRole, gaps: report.gaps, strengths: report.strengths, explanation: report.explanation };
}

// Server-sent events (task 4). The reply is produced by the same turn as sendMessage (providers here do not stream tokens), then
// delivered in word-sized events. WHAT CANCEL STOPS: delivery of the remaining events, and the turn itself when the client is
// already gone before it starts (no model call is made). A model call already in flight cannot be recalled.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} sessionId
 * @param {any} message
 * @param {{ aborted: any; }} signal
 */
async function* streamMessage(orgId, userId, sessionId, message, signal) {
  if (signal.aborted) return;
  const result = await sendMessage(orgId, userId, sessionId, message);
  for (const word of String(result.message).split(/(\s+)/)) {
    if (signal.aborted) return;
    if (word) yield word;
  }
}

const cacheStats = () => ({ ...coachCache.stats(), hitRate: coachCache.hitRate() });

module.exports = { createSession, listSessions, sendMessage, streamMessage, cacheStats, requestSkillGap, getLatestSkillGap };

const learningRepository = require('./learning.repository');
const coachingRepository = require('../coaching/coaching.repository');
const ApiError = require('../../lib/ApiError');
const learningAgent = require('../../ai/agents/learningAgent');

function shapeRec(rec) {
  return { items: rec.items };
}

async function resolveSkillGapReport(orgId, userId, skillGapReportId) {
  const report = skillGapReportId
    ? await coachingRepository.findSkillGapReportByIdScoped(orgId, skillGapReportId)
    : await coachingRepository.findLatestSkillGapReportForUser(orgId, userId);

  if (!report || String(report.userId) !== String(userId)) {
    throw ApiError.badRequest('Run a skill gap analysis first');
  }
  return report;
}

// Synchronous — one bounded LLM call over a short list of gaps, same class
// of work as Resume Review and Skill Gap Analysis (both already synchronous
// in this codebase).
async function getRecommendations(orgId, userId, skillGapReportId) {
  const report = await resolveSkillGapReport(orgId, userId, skillGapReportId);

  const { items } = await learningAgent.recommend({
    orgId,
    userId,
    targetRole: report.targetRole,
    gaps: report.gaps,
  });

  const rec = await learningRepository.create(orgId, userId, { skillGapReportId: report._id, items });
  return shapeRec(rec);
}

// A plan the user is asked to approve (AGT-01). The agent proposes the resources and asks to save
// them; nothing is saved until the user approves through POST /agent-runs/:id/decision.
// Returns the run: 'awaiting_approval' with the action described, or 'completed' if the model
// answered without asking to save.
async function proposePlan(orgId, userId, skillGapReportId) {
  const report = await resolveSkillGapReport(orgId, userId, skillGapReportId);
  const run = await learningAgent.proposePlan({ orgId, userId, targetRole: report.targetRole, gaps: report.gaps, skillGapReportId: report._id });
  return { runId: run.runId, status: run.status, reason: run.reason, pending: run.pending || null, items: run.reply ? run.reply.items : null };
}

async function getLatest(orgId, userId) {
  const rec = await learningRepository.findLatestByUser(orgId, userId);
  return rec ? shapeRec(rec) : { items: [] };
}

module.exports = { getRecommendations, proposePlan, getLatest };

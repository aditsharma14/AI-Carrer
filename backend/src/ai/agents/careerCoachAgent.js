const { z } = require('zod');
const { runAgent } = require('../runtime/runtime');
const { defineTool } = require('../runtime/tool');
const { chunkResumeVersion, chunkConversation } = require('../rag/chunking');
const { namesByUserId } = require('../../modules/retrieval/accountNames');
const { retrieveTopChunks } = require('../rag/retriever');
const { fitHistory } = require('../context/historyWindow');
const careerCoachService = require('../services/careerCoach.service');
const resumeRepository = require('../../modules/resumes/resume.repository');
const coachingRepository = require('../../modules/coaching/coaching.repository');
const env = require('../../config/env');

// Tools this agent can call: a repository read we already own, never an arbitrary external API.
// The handler gets the run's context (tenant and user, set by the server); the model supplies no arguments.
const getLatestSkillGap = defineTool({
  name: 'getLatestSkillGap',
  description: "Fetch the user's most recent skill-gap analysis (target role and missing skills). Use when the question is about what to learn or how ready they are for a role.",
  permission: 'coaching:read',
  input: z.object({}),
  output: z.union([
    z.object({ targetRole: z.string(), gaps: z.array(z.object({ skill: z.string(), priority: z.string().optional() })) }),
    z.object({ message: z.string() }),
  ]),
  handler: async (/** @type {any} */ _args, /** @type {{ orgId: any; userId: any; }} */ ctx) => {
    const report = await coachingRepository.findLatestSkillGapReportForUser(ctx.orgId, ctx.userId);
    return report ? { targetRole: report.targetRole, gaps: report.gaps } : { message: 'No skill gap analysis on file yet' };
  },
});

// The coach's one WRITE tool. It never runs on the model's say-so: the run pauses as 'awaiting_approval' with the description below,
// and Node writes the goal once, only if the owner approves (POST /agent-runs/:id/decision). The goal's owner and tenant come from the
// run's context, never from the arguments.
const saveGoal = defineTool({
  name: 'saveGoal',
  description: "Save a career goal for the user (a short title and optionally why it matters). The user must approve this before anything is saved. Use it only when the user asks to set or save a goal.",
  permission: 'coaching:save',
  write: true,
  input: z.object({ title: z.string().min(1).max(200), why: z.string().max(500).optional() }),
  output: z.object({ saved: z.literal(true), goalId: z.string() }),
  /**
   * @param {{ title: any, why: any }} param0
   */
  describe: ({ title, why }) => `Save the goal "${title}"${why ? ` (${why})` : ''}`,
  /**
   * @param {{ title: any, why: any }} param0
   */
  handler: async ({ title, why }, /** @type {{ orgId: any; userId: any; }} */ ctx) => {
    const goal = await coachingRepository.createGoal(ctx.orgId, ctx.userId, { title, why });
    return { saved: true, goalId: String(goal._id) };
  },
});

const agent = {
  name: 'careerCoach',
  pythonAgent: true, // ai_service has this agent's step loop and prompt (AI_SERVICE_AGENT); the JavaScript loop stays the fallback
  resumable: true, // its input is kept in the AgentRun (secrets masked) so a run that paused for approval can be rebuilt when the user decides
  tools: [getLatestSkillGap, saveGoal],
  /**
   * @param {{ message: any, history: any, retrievedContext: any, earlierSummary: any }} param0
   */
  build: ({ message, history, retrievedContext, earlierSummary }) => ({
    promptVersion: 'careerCoach.v2',
    buildMessages: (/** @type {any} */ toolResult) => careerCoachService.buildMessages({ message, history, retrievedContext, toolResult, earlierSummary }),
    // The same inputs as buildMessages, for the AI service (AI_SERVICE_COACH), which builds the careerCoach.v2 prompt itself.
    turn: (/** @type {any} */ toolResult) => ({ kind: 'careerCoach', message, history, retrievedContext, toolResult, earlierSummary }),
    fallback: () => 'I could not complete this coaching response within my limits.',
  }),
  // After the owner decides a paused run, what the coach says next belongs in the conversation the run came from.
  /**
   * @param {{ orgId: any, userId: any, input: any, decision: any, outcome: any }} param0
   */
  recordDecisionReply: async ({ orgId, userId, input, decision, outcome }) => {
    if (!input?.sessionId) return;
    const session = await coachingRepository.findSessionScoped(orgId, input.sessionId);
    if (!session || String(session.userId) !== String(userId)) return;
    const text = outcome.reply || (outcome.pending ? `I can do this for you, if you approve: ${outcome.pending.description}` : decision === 'approve' ? 'Done.' : 'Okay, I will not do that.');
    await coachingRepository.appendMessage(orgId, input.sessionId, { role: 'assistant', text });
  },
};

// This is the part that makes Career Coach an AGENT and not just an AI service: it gathers context
// (RAG) and runs the budgeted tool loop. ai/services/careerCoach.service.js stays a single-call
// building block.
// Returns the whole run result: a reply, or a pause with what the user is asked to approve.
/**
 * @param {{ orgId: any, userId: any, message: any, history: any, sessionId: any }} param0
 */
async function converseDetailed({ orgId, userId, message, history, sessionId }) {
  // The conversation is cut to a token budget before anything is built from it (AI-01).
  const window = fitHistory(history, { maxTokens: env.agents.contextMaxTokens });

  const { items: recentResumes } = await resumeRepository.listByOrgUser(orgId, userId, { limit: 1 });
  /**
   * @type {{ type: string; text: any; }[]}
   */
  let resumeChunks = [];
  if (recentResumes[0]) {
    const resume = await resumeRepository.findByIdScoped(orgId, recentResumes[0]._id);
    // The same masked chunks that are embedded and stored (the name, contact details and years replaced; audit round 2, M1): what the model is
    // handed from the resume is the signal, not who the person is.
    if (resume?.currentVersionId) resumeChunks = chunkResumeVersion(resume.currentVersionId, { names: (await namesByUserId([userId])).get(String(userId)) ?? [] });
  }

  const conversationChunks = chunkConversation(window.history);
  // Ids are per turn (c1, c2, ...): the model may cite [c:c1], and groundReply rejects any id not in this list.
  const retrievedContext = (await retrieveTopChunks([...resumeChunks, ...conversationChunks], message)).map((/** @type {any} */ c, /** @type {number} */ i) => ({ ...c, id: `c${i + 1}` }));

  const run = await runAgent({
    agent,
    input: { message, history: window.history, retrievedContext, earlierSummary: window.earlierSummary, sessionId: sessionId ? String(sessionId) : null }, // sessionId: where the decision's reply is stored
    ctx: { orgId, userId },
    options: { allowWrites: true },
  });
  return { ...run, retrieved: retrievedContext.map((/** @type {{ id: any; text: any; }} */ c) => ({ id: c.id, text: c.text })) };
}

/**
 * @param {{ orgId: any; userId: any; message: any; history: any; sessionId: any; }} args
 */
async function converse(args) {
  return (await converseDetailed(args)).reply;
}

module.exports = { converse, converseDetailed, agent, tools: { getLatestSkillGap, saveGoal } };

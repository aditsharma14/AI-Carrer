const { z } = require('zod');
const { runAgent } = require('../runtime/runtime');
const { defineTool } = require('../runtime/tool');
const { chunkResume, chunkConversation } = require('../rag/chunking');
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
  handler: async (_args, ctx) => {
    const report = await coachingRepository.findLatestSkillGapReportForUser(ctx.orgId, ctx.userId);
    return report ? { targetRole: report.targetRole, gaps: report.gaps } : { message: 'No skill gap analysis on file yet' };
  },
});

const agent = {
  name: 'careerCoach',
  pythonAgent: true, // ai_service has this agent's step loop and prompt (AI_SERVICE_AGENT); the JavaScript loop stays the fallback
  tools: [getLatestSkillGap],
  build: ({ message, history, retrievedContext, earlierSummary }) => ({
    promptVersion: 'careerCoach.v2',
    buildMessages: (toolResult) => careerCoachService.buildMessages({ message, history, retrievedContext, toolResult, earlierSummary }),
    mock: () => careerCoachService.mockReply({ message, retrievedContext }),
    // The same inputs as buildMessages, for the AI service (AI_SERVICE_COACH), which builds the careerCoach.v2 prompt itself.
    turn: (toolResult) => ({ kind: 'careerCoach', message, history, retrievedContext, toolResult, earlierSummary }),
    fallback: () => careerCoachService.mockReply({ message, retrievedContext }).reply,
  }),
};

// This is the part that makes Career Coach an AGENT and not just an AI service: it gathers context
// (RAG) and runs the budgeted tool loop. ai/services/careerCoach.service.js stays a single-call
// building block.
async function converse({ orgId, userId, message, history }) {
  // The conversation is cut to a token budget before anything is built from it (AI-01).
  const window = fitHistory(history, { maxTokens: env.agents.contextMaxTokens });

  const { items: recentResumes } = await resumeRepository.listByOrgUser(orgId, userId, { limit: 1 });
  let resumeChunks = [];
  if (recentResumes[0]) {
    const resume = await resumeRepository.findByIdScoped(orgId, recentResumes[0]._id);
    if (resume?.currentVersionId) resumeChunks = chunkResume(resume.currentVersionId.structuredData);
  }

  const conversationChunks = chunkConversation(window.history);
  const retrievedContext = await retrieveTopChunks([...resumeChunks, ...conversationChunks], message);

  const run = await runAgent({
    agent,
    input: { message, history: window.history, retrievedContext, earlierSummary: window.earlierSummary },
    ctx: { orgId, userId },
  });
  return run.reply;
}

module.exports = { converse, agent, tools: { getLatestSkillGap } };

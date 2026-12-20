const { z } = require('zod');
const { runAgent } = require('../runtime/runtime');
const { defineTool } = require('../runtime/tool');
const mockInterviewAgentService = require('../services/mockInterviewAgent.service');
const resumeRepository = require('../../modules/resumes/resume.repository');

// One tool: the candidate's resume summary, so feedback can ground itself in their real background
// ("you mentioned 3 years of React") instead of judging the transcript in a vacuum.
const getResumeSummary = defineTool({
  name: 'getResumeSummary',
  description: "Fetch the candidate's resume summary so feedback can reference their real background.",
  permission: 'interview:practice',
  input: z.object({}),
  output: z.union([z.string(), z.object({ message: z.string() })]),
  handler: async (/** @type {any} */ _args, /** @type {{ orgId: any; userId: any; }} */ ctx) => {
    const { items } = await resumeRepository.listByOrgUser(ctx.orgId, ctx.userId, { limit: 1 });
    if (!items[0]) return { message: 'No resume on file' };
    const resume = await resumeRepository.findByIdScoped(ctx.orgId, items[0]._id);
    return /** @type {any} */ (resume?.currentVersionId)?.structuredData?.summary || { message: 'No resume content yet' };
  },
});

const agent = {
  name: 'interview',
  pythonAgent: true, // ai_service runs this agent's step loop and builds its prompt (AI_SERVICE_AGENT); the JavaScript loop stays the fallback
  tools: [getResumeSummary],
  /**
   * @param {{ targetRole: any, transcript: any }} param0
   */
  build: ({ targetRole, transcript }) => ({
    promptVersion: 'mockInterviewAgent.v2',
    buildMessages: (/** @type {any} */ toolResult) => mockInterviewAgentService.buildMessages({ targetRole, transcript, toolResult }),
    turn: () => ({ kind: 'interview', targetRole, transcript }),
    fallback: () => ({
      strengths: [],
      improvements: ['Interview feedback could not be completed.'],
      scorePerQuestion: [],
    }),
  }),
};

// Evaluates a FINISHED transcript. It never picks the next question (that is a fixed walk through
// the InterviewSet, owned by interview.service.js).
/**
 * @param {{ orgId: any, userId: any, targetRole: any, transcript: any }} param0
 */
async function evaluateSession({ orgId, userId, targetRole, transcript }) {
  const run = await runAgent({ agent, input: { targetRole, transcript }, ctx: { orgId, userId } });
  return run.reply;
}

module.exports = { evaluateSession, agent, tools: { getResumeSummary } };

const { z } = require('zod');
const { runAgent } = require('../runtime/runtime');
const { defineTool } = require('../runtime/tool');
const candidateSummaryService = require('../services/candidateSummary.service');
const resumeRepository = require('../../modules/resumes/resume.repository');

// One tool: fetch the candidate's full structured resume if the model decides the match score and
// skills alone are not enough. The resume lives in the CANDIDATE's organization, not the
// recruiter's: which one is a server-side binding set from the application the recruiter is
// looking at (ctx.bindings), never an argument the model can change.
const getFullResume = defineTool({
  name: 'getFullResume',
  description: "Fetch the candidate's full structured resume (summary, experience, education). Use only if the match data alone is not enough to write the summary.",
  permission: 'candidate:view',
  input: z.object({}),
  output: z.union([z.record(z.string(), z.unknown()), z.object({ message: z.string() })]),
  handler: async (_args, ctx) => {
    const { candidateOrgId, resumeId } = ctx.bindings;
    const resume = await resumeRepository.findByIdScoped(candidateOrgId, resumeId);
    return resume?.currentVersionId?.structuredData || { message: 'Resume not available' };
  },
});

const agent = {
  name: 'hiring',
  tools: [getFullResume],
  build: ({ candidateProfile, matchResult }) => ({
    promptVersion: 'candidateSummary.v2',
    buildMessages: (toolResult) => candidateSummaryService.buildMessages({ candidateProfile, matchResult, toolResult }),
    mock: () => candidateSummaryService.mockReply({ candidateProfile, matchResult }),
    fallback: () => candidateSummaryService.mockReply({ candidateProfile, matchResult }).reply,
  }),
};

// orgId and userId are the RECRUITER's (the caller). candidateOrgId and resumeId are where the
// candidate's resume is, taken by the service from the application.
async function summarizeCandidate({ orgId, userId, candidateProfile, matchResult, candidateOrgId, resumeId }) {
  const run = await runAgent({
    agent,
    input: { candidateProfile, matchResult },
    ctx: { orgId, userId, bindings: { candidateOrgId, resumeId } },
  });
  return run.reply;
}

module.exports = { summarizeCandidate, agent, tools: { getFullResume } };

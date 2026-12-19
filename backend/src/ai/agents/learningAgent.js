const { z } = require('zod');
const { runAgent, resumeRun } = require('../runtime/runtime');
const { defineTool } = require('../runtime/tool');
const learningRecommenderService = require('../services/learningRecommender.service');
const learningRepository = require('../../modules/learning/learning.repository');

// The user's previously recommended resources, so a real provider can avoid suggesting the same
// course twice when the user regenerates.
const getPreviousRecommendations = defineTool({
  name: 'getPreviousRecommendations',
  description: 'Fetch titles of resources previously recommended to this user, to avoid repeating them.',
  permission: 'learning:read',
  input: z.object({}),
  output: z.union([z.array(z.string()), z.object({ message: z.string() })]),
  handler: async (/** @type {any} */ _args, /** @type {{ orgId: any; userId: any; }} */ ctx) => {
    const previous = await learningRepository.findLatestByUser(ctx.orgId, ctx.userId);
    return previous ? previous.items.map((item) => item.title) : { message: 'No previous recommendations' };
  },
});

// The one WRITE tool in the product so far. It saves a learning plan, so it never runs on the
// model's say-so: the run pauses as 'awaiting_approval' with the description below, and the write
// happens only if the user approves it (POST /agent-runs/:id/decision). Which skill-gap report the
// plan belongs to is a server-side binding, not an argument.
const ITEM = z.object({
  title: z.string().min(1).max(200),
  provider: z.string().min(1).max(100),
  skill: z.string().min(1).max(100),
  url: z.string().max(500).regex(/^https?:\/\//i, 'must be an http(s) URL').nullable().optional(),
});
const saveLearningPlan = defineTool({
  name: 'saveLearningPlan',
  description: "Save the recommended resources as the user's learning plan. The user must approve this before anything is saved.",
  permission: 'learning:save',
  write: true,
  input: z.object({ items: z.array(ITEM).min(1).max(20) }),
  output: z.object({ saved: z.literal(true), planId: z.string(), count: z.number() }),
  /**
   * @param {{ items: any }} param0
   */
  describe: ({ items }) => `Save a learning plan with ${items.length} resource${items.length === 1 ? '' : 's'}: ${items.map((/** @type {{ title: any; }} */ i) => i.title).join('; ')}`,
  /**
   * @param {{ items: any }} param0
   */
  handler: async ({ items }, /** @type {{ orgId: any; userId: any; bindings: { skillGapReportId: any; }; }} */ ctx) => {
    const rec = await learningRepository.create(ctx.orgId, ctx.userId, {
      skillGapReportId: ctx.bindings.skillGapReportId,
      items: items.map((/** @type {{ url: any; }} */ i) => ({ ...i, url: i.url ?? null })),
    });
    return { saved: true, planId: String(rec._id), count: items.length };
  },
});

const agent = {
  name: 'learning',
  pythonAgent: true, // ai_service runs this agent's step loop and builds its prompt (AI_SERVICE_AGENT); the JavaScript loop stays the fallback
  tools: [getPreviousRecommendations],
  /**
   * @param {{ targetRole: any, gaps: any }} param0
   */
  build: ({ targetRole, gaps }) => ({
    promptVersion: 'learningRecommender.v2',
    buildMessages: (/** @type {any} */ toolResult) => learningRecommenderService.buildMessages({ targetRole, gaps, toolResult }),
    turn: () => ({ kind: 'learning', targetRole, gaps }),
    /**
     * @param {{ skill: any }} param0
     */
    fallback: () => ({ items: gaps.map(({ skill }) => ({ skill, title: 'Recommended courses', provider: 'Coursera', url: 'https://www.coursera.org' })) }),
  }),
};

// The same agent, offered the write tool. Resumable: its input is kept in the AgentRun so it can be
// rebuilt when the user decides. In stub mode it proposes the plan straight away, so the
// approval flow works end to end without a real model.
const planAgent = {
  name: 'learningPlan',
  pythonAgent: true, // the same prompt and loop in the service; the write is still Node's: the service returns the pause, Node stores it and runs the approved write
  resumable: true,
  tools: [getPreviousRecommendations, saveLearningPlan],
  /**
   * @param {{ skillGapReportId: any }} param0
   */
  bindingsFrom: ({ skillGapReportId }) => ({ skillGapReportId }),
  /**
   * @param {{ targetRole: any, gaps: any }} param0
   */
  build: ({ targetRole, gaps }) => ({
    promptVersion: 'learningRecommender.v2',
    buildMessages: (/** @type {any} */ toolResult) => learningRecommenderService.buildMessages({ targetRole, gaps, toolResult }),
    turn: () => ({ kind: 'learning', targetRole, gaps }),
    /**
     * @param {{ skill: any }} param0
     */
    fallback: () => ({ items: gaps.map(({ skill }) => ({ skill, title: 'Recommended courses', provider: 'Coursera', url: 'https://www.coursera.org' })) }),
  }),
};

/**
 * @param {{ orgId: any, userId: any, targetRole: any, gaps: any }} param0
 */
async function recommend({ orgId, userId, targetRole, gaps }) {
  const run = await runAgent({ agent, input: { targetRole, gaps }, ctx: { orgId, userId } });
  return run.reply;
}

// Starts a plan run. Returns as soon as the run ends or pauses for approval.
/**
 * @param {{ orgId: any, userId: any, targetRole: any, gaps: any, skillGapReportId: any }} param0
 */
function proposePlan({ orgId, userId, targetRole, gaps, skillGapReportId }, options = {}) {
  return runAgent({
    agent: planAgent,
    input: { targetRole, gaps, skillGapReportId: String(skillGapReportId) },
    ctx: { orgId, userId },
    options: { ...options, allowWrites: true },
  });
}

module.exports = { recommend, proposePlan, agent, planAgent, resumeRun, tools: { getPreviousRecommendations, saveLearningPlan } };

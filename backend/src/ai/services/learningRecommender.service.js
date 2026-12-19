const buildLearningRecommenderPrompt = require('../prompts/learningRecommender.v2');

// Single-call building block, same split as careerCoach.service.js —
// learningAgent.js owns deciding whether it needs the user's previously
// recommended resources before building this prompt.
/**
 * @param {{ targetRole: any, gaps: any, toolResult: any }} param0
 */
function buildMessages({ targetRole, gaps, toolResult }) {
  return buildLearningRecommenderPrompt({ targetRole, gaps, toolResult });
}

module.exports = { buildMessages };

const buildLearningRecommenderPrompt = require('../prompts/learningRecommender.v2');

// Single-call building block, same split as careerCoach.service.js —
// learningAgent.js owns deciding whether it needs the user's previously
// recommended resources before building this prompt.
function buildMessages({ targetRole, gaps, toolResult }) {
  return buildLearningRecommenderPrompt({ targetRole, gaps, toolResult });
}

module.exports = { buildMessages };

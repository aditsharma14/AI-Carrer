const buildCareerCoachPrompt = require('../prompts/careerCoach.v2');

// The single-call building block. No loop, no tools, no RAG fetching here —
// careerCoachAgent.js owns all of that and calls into this file for just
// "build the messages for this turn."
/**
 * @param {{ message: any, history: any, retrievedContext: any, toolResult: any, earlierSummary: any }} param0
 */
function buildMessages({ message, history, retrievedContext, toolResult, earlierSummary }) {
  return buildCareerCoachPrompt({ message, history, retrievedContext, toolResult, earlierSummary });
}

module.exports = { buildMessages };

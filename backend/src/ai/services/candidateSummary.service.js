const buildCandidateSummaryPrompt = require('../prompts/candidateSummary.v2');

// Single-call building block; hiringAgent.js owns deciding whether it needs
// the candidate's full resume before summarizing.
/**
 * @param {{ candidateProfile: any, matchResult: any, toolResult: any }} param0
 */
function buildMessages({ candidateProfile, matchResult, toolResult }) {
  return buildCandidateSummaryPrompt({ candidateProfile, matchResult, toolResult });
}

module.exports = { buildMessages };

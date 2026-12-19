const aiClient = require('../client/aiClient');
const buildCandidateRankerPrompt = require('../prompts/candidateRanker.v2');

// Deterministic re-sort, not an LLM call — see docs/ARCHITECTURE.md §5.2:
// "ranking is a comparator function, not an AI problem" once every
// candidate's score already exists (jobMatcher.service.js computed those).
/**
 * @param {any} matchResults
 */
function rankByScore(matchResults) {
  return [...matchResults].sort((a, b) => b.score - a.score).map((result, index) => ({ ...result, rank: index + 1 }));
}

// The one optional LLM call in this service — a recruiter explicitly asking
// "why did A rank above B," never run automatically over a full list.
/**
 * @param {{ score: any; matchedSkills: any[]; }} candidateA
 * @param {{ score: any; matchedSkills: any[]; }} candidateB
 */
async function explainRanking(candidateA, candidateB) {
  return aiClient.complete({
    promptVersion: 'candidateRanker.v2',
    messages: buildCandidateRankerPrompt(candidateA, candidateB),
  });
}

module.exports = { rankByScore, explainRanking };

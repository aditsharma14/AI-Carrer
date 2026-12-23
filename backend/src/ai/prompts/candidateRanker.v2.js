const { dataBlock, skillList, DATA_RULE } = require('./dataBlock');

// Ranking itself is a deterministic sort by score (candidateRanker.service.js
// never calls an LLM for the sort). This prompt only powers the optional
// "explain why A ranked above B" call a recruiter can request on demand.
//
// v2: skill names come from parsed resumes, so they are wrapped as data.
module.exports = function buildCandidateRankerPrompt(/** @type {{ score: any; matchedSkills: any[]; }} */ candidateA, /** @type {{ score: any; matchedSkills: any[]; }} */ candidateB) {
  return [
    {
      role: 'system',
      content:
        'You explain, in one sentence, why one candidate ranked above another, using only the scores and skills given. ' +
        'Never speculate about anything not in the data. ' +
        DATA_RULE,
    },
    {
      role: 'user',
      content:
        dataBlock(
          'candidate_data',
          `Candidate A — score ${candidateA.score}%, matched: ${skillList(candidateA.matchedSkills) || 'none'}\n` +
            `Candidate B — score ${candidateB.score}%, matched: ${skillList(candidateB.matchedSkills) || 'none'}`
        ) + '\n\nWhich ranked higher and why, in one sentence?',
    },
  ];
};

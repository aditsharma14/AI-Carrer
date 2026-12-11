const buildMockInterviewAgentPrompt = require('../prompts/mockInterviewAgent.v2');

// Single-call building block, same split as careerCoach.service.js and
// candidateSummary.service.js — interviewAgent.js owns deciding whether it
// needs the candidate's resume before grading.
function buildMessages({ targetRole, transcript, toolResult }) {
  return buildMockInterviewAgentPrompt({ targetRole, transcript, toolResult });
}

module.exports = { buildMessages };

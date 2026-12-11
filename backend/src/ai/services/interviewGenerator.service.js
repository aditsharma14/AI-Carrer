const aiClient = require('../client/aiClient');
const buildInterviewGeneratorPrompt = require('../prompts/interviewGenerator.v1');

async function generateQuestions({ targetRole, jobDescription, type }) {
  return aiClient.complete({
    promptVersion: 'interviewGenerator.v1',
    messages: buildInterviewGeneratorPrompt({ targetRole, jobDescription, type }),
  });
}

module.exports = { generateQuestions };

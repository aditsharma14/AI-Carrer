const aiClient = require('../client/aiClient');
const buildInterviewGeneratorPrompt = require('../prompts/interviewGenerator.v1');

/**
 * @param {{ targetRole: any, jobDescription: any, type: any }} param0
 */
async function generateQuestions({ targetRole, jobDescription, type }) {
  return aiClient.complete({
    promptVersion: 'interviewGenerator.v1',
    messages: buildInterviewGeneratorPrompt({ targetRole, jobDescription, type }),
  });
}

module.exports = { generateQuestions };

const aiClient = require('../client/aiClient');
const buildResumeReviewerPrompt = require('../prompts/resumeReviewer.v1');

async function reviewResume({ structuredData }) {
  // Structured outputs need an object at the root, hence { suggestions }.
  const { suggestions } = await aiClient.complete({
    promptVersion: 'resumeReviewer.v1',
    messages: buildResumeReviewerPrompt(structuredData),
  });

  return { suggestions };
}

module.exports = { reviewResume };

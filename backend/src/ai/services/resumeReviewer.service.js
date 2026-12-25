const aiClient = require('../client/aiClient');
const buildResumeReviewerPrompt = require('../prompts/resumeReviewer.v1');
const { maskValueForProvider } = require('../privacy/maskAttributes');

/**
 * @param {{ structuredData: any }} param0
 */
async function reviewResume({ structuredData }) {
  // Structured outputs need an object at the root, hence { suggestions }.
  const { suggestions } = await aiClient.complete({
    promptVersion: 'resumeReviewer.v1',
    messages: buildResumeReviewerPrompt(maskValueForProvider(structuredData)) // the review needs no email, link, phone number or address; a Mongoose subdocument is made plain first
  });

  return { suggestions };
}

module.exports = { reviewResume };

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
    messages: buildResumeReviewerPrompt(maskValueForProvider(structuredData)) // the review needs no email, link, phone number or address (audit M5); a Mongoose subdocument is made plain first (audit round 2, B1)
  });

  return { suggestions };
}

module.exports = { reviewResume };

const buildCareerCoachPrompt = require('../prompts/careerCoach.v2');

// The single-call building block. No loop, no tools, no RAG fetching here —
// careerCoachAgent.js owns all of that and calls into this file for just
// "build the messages for this turn" / "what would a stub reply look like."
function buildMessages({ message, history, retrievedContext, toolResult, earlierSummary }) {
  return buildCareerCoachPrompt({ message, history, retrievedContext, toolResult, earlierSummary });
}

// Stub only (no real model): a message of the form "Save my goal: <title>" makes the stub propose the saveGoal tool, so the
// approve-or-reject flow can be exercised end to end without a key (the learning agent's stub does the same). Any other message,
// and every real provider, is unaffected.
const SAVE_GOAL = /^\s*save (?:my |a )?goal\s*:\s*(\S.{0,199})$/i;

function mockReply({ message, retrievedContext, toolResult = null }) {
  if (toolResult && toolResult.saved === true) return { reply: 'Done. I saved that goal.', toolCall: null };
  const wanted = toolResult === null ? SAVE_GOAL.exec(message || '') : null;
  if (wanted) return { reply: null, toolCall: { name: 'saveGoal', args: { title: wanted[1].trim() } } };
  const topChunk = retrievedContext?.[0];
  const grounding = topChunk
    ? ` Looking at your background, I can see: "${topChunk.text.slice(0, 120)}" — let's build on that.`
    : '';

  return {
    reply: `Thanks for sharing that.${grounding} A concrete next step related to "${message}" would be worth trying this week.`,
    toolCall: null,
  };
}

module.exports = { buildMessages, mockReply };

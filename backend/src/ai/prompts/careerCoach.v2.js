const { dataBlock, DATA_RULE } = require('./dataBlock');

// v2: retrieved context and tool results moved out of system messages into
// the user turn as tagged data. In v1 they were role:'system', which gave
// resume text the same authority as our own instructions.
//
// retrievedContext comes from ai/rag/retriever.js — already-ranked chunks
// from THIS user's own resume and conversation history.
/**
 * @param {{ message: any, history?: any, retrievedContext?: any, toolResult: any, earlierSummary: any }} param0
 */
module.exports = function buildCareerCoachPrompt({ message, history = [], retrievedContext = [], toolResult, earlierSummary }) {
  const contextBlock = retrievedContext.length
    ? dataBlock('context', retrievedContext.map((/** @type {any} */ c) => (c.id ? `[c:${c.id}] ${c.text}` : c.text)).join('\n---\n'))
    : '(no relevant context retrieved for this question)';

  const finalUserTurn = [
    // Present only when a long conversation was cut to fit the budget (AI-01): what the cut turns were about.
    earlierSummary ? `Earlier in this conversation (older messages were shortened):
${dataBlock('earlier_conversation', earlierSummary)}` : null,
    'Background retrieved for this question:',
    contextBlock,
    toolResult ? `Result of the tool you called:\n${dataBlock('tool_result', toolResult)}` : null,
    `Question: ${message}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    {
      role: 'system',
      content:
        'You are a career coach. Ground every answer in the background provided — never give generic advice when ' +
        'specific resume or skill-gap data is available. Give one or two concrete next steps. ' +
        'When you rely on a labelled background item, cite it as [c:<id>] using only ids that appear in the context. ' +
        DATA_RULE,
    },
    ...history.map((/** @type {any} */ m) => ({ role: m.role, content: m.text })),
    { role: 'user', content: finalUserTurn },
  ];
};

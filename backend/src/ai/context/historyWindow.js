// A token budget for conversation history (AI-01). Before, every earlier message was sent on every
// turn, so cost and latency grew with the conversation until a context window or a document size
// ran out. Now the newest messages that fit the budget are kept whole, anything older is dropped,
// and a short deterministic summary of what the dropped turns were about is carried instead (no
// model call, so no extra cost and no extra failure).
//
// Tokens are ESTIMATED (about 4 characters each, plus a small per-message overhead): the point is a
// bound that holds for any provider, not an exact count.
const CHARS_PER_TOKEN = 4;
const MESSAGE_OVERHEAD_TOKENS = 4;
const SUMMARY_SHARE = 0.15; // of the budget, reserved for the summary of dropped turns
const SNIPPET_CHARS = 100;

const estimateTokens = (/** @type {string} */ text) => Math.ceil(String(text ?? '').length / CHARS_PER_TOKEN) + MESSAGE_OVERHEAD_TOKENS;

// messages: [{ role, text }] oldest first. Returns { history, earlierSummary, dropped, tokens }.
/**
 * @param {string | any[]} messages
 * @param {{ maxTokens: any }} param1
 */
function fitHistory(messages, { maxTokens }) {
  const summaryBudget = Math.floor(maxTokens * SUMMARY_SHARE);
  const keepBudget = maxTokens - summaryBudget;
  // One message longer than half the budget is cut, so a single huge message cannot crowd out the rest.
  const maxMessageChars = Math.floor((keepBudget / 2) * CHARS_PER_TOKEN);

  const kept = [];
  let used = 0;
  let index = messages.length - 1;
  for (; index >= 0; index--) {
    const text = String(messages[index].text ?? '');
    const bounded = text.length > maxMessageChars ? `${text.slice(0, maxMessageChars)}…` : text;
    const cost = estimateTokens(bounded);
    if (used + cost > keepBudget) break;
    kept.unshift({ ...messages[index], text: bounded });
    used += cost;
  }

  const dropped = messages.slice(0, index + 1);
  let earlierSummary = null;
  if (dropped.length > 0) {
    const topics = [];
    let chars = 0;
    const cap = summaryBudget * CHARS_PER_TOKEN;
    for (let i = dropped.length - 1; i >= 0; i--) {
      if (dropped[i].role !== 'user') continue;
      const snippet = String(dropped[i].text ?? '').replace(/\s+/g, ' ').trim().slice(0, SNIPPET_CHARS);
      if (!snippet || chars + snippet.length > cap) break;
      topics.unshift(snippet);
      chars += snippet.length + 3;
    }
    earlierSummary = `${dropped.length} earlier message${dropped.length === 1 ? '' : 's'} not shown.${topics.length ? ` The user had asked about: ${topics.join(' | ')}` : ''}`;
  }

  return { history: kept, earlierSummary, dropped: dropped.length, tokens: used + (earlierSummary ? estimateTokens(earlierSummary) : 0) };
}

module.exports = { fitHistory, estimateTokens };

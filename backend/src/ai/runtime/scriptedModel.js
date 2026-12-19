// A model provider that replays an exact script instead of calling a model. Used by the runtime's
// tests, by replay (ai/runtime/replay.js) and by the agent evaluation (backend/eval/suites/agents.js):
// with it, "the model asks for tool X with arguments Y" is a fixed fact, so the loop's behaviour is
// testable without any model.
//
//   const model = scriptedModel([
//     { toolCall: { name: 'getLatestSkillGap', args: {} }, usage: { tokensIn: 100, tokensOut: 20 } },
//     { reply: 'You should learn Docker.' },
//     (messages) => ({ reply: messages.some(...) ? 'obeyed' : 'ignored' }),   // reacts to its prompt
//   ]);
//   await runAgent({ ..., complete: model.complete });
//   model.calls  // [{ messages, tools, promptVersion }]
//
// A step may also carry { toolCalls: [...] } (several in one step), { throw: Error } or
// { delayMs } (to hit a time budget).
/**
 * @param {string | any[]} steps
 */
function scriptedModel(steps) {
  /**
   * @type {{ promptVersion: any; messages: any; tools: any[]; }[]}
   */
  const calls = [];
  let index = 0;
  /**
   * @param {{ promptVersion: any, messages: any, tools?: any, usage: any }} param0
   */
  async function complete({ promptVersion, messages, tools = [], usage }) {
    calls.push({ promptVersion, messages, tools });
    if (index >= steps.length) throw new Error(`scriptedModel: the script has ${steps.length} step(s) and a ${index + 1}th model call was made`);
    const raw = steps[index++];
    const step = typeof raw === 'function' ? raw(messages, { tools, call: index }) : raw;
    if (step.delayMs) await new Promise((resolve) => setTimeout(resolve, step.delayMs));
    if (step.throw) throw step.throw;
    if (usage) Object.assign(usage, { provider: 'scripted', model: 'script', tokensIn: 0, tokensOut: 0, latencyMs: step.delayMs || 0, ...step.usage });
    const toolCalls = step.toolCalls || (step.toolCall ? [step.toolCall] : []);
    if (toolCalls.length) return { reply: null, toolCall: toolCalls[0], toolCalls };
    return { reply: step.reply, toolCall: null };
  }
  return { complete, calls, get consumed() { return index; } };
}

module.exports = { scriptedModel };

const { getSchema } = require('../schemas');

class AiOutputError extends Error {
  /**
   * @param {any} promptVersion
   * @param {any} issues
   */
  constructor(promptVersion, issues) {
    super(`AI output for ${promptVersion} did not match its schema`);
    this.name = 'AiOutputError';
    this.issues = issues;
  }
}

// In-process usage counters. Not a metrics system (that is separate observability work) — just enough for the evaluation suite and local debugging to
// answer "how many calls, how many tokens, how often did the repair retry
// fire, how often did output fail validation" for a run.
function freshStats() {
  return /** @type {{ calls: number, errors: number, outputErrors: number, repaired: number, fallbacks: number, breakerSkips: number, tokensIn: number, tokensOut: number, latenciesMs: number[] }} */ ({ calls: 0, errors: 0, outputErrors: 0, repaired: 0, fallbacks: 0, breakerSkips: 0, tokensIn: 0, tokensOut: 0, latenciesMs: [] });
}
const stats = freshStats(); // one object for the life of the process: the modules that share it never see a stale copy
const getStats = () => ({ ...stats, latenciesMs: [...stats.latenciesMs] });
const resetStats = () => {
  Object.assign(stats, freshStats());
};

// Validates against the promptVersion's contract (ai/schemas.js) for EVERY
// provider — including the stub, so a mock that drifts from what a real
// model is constrained to return fails loudly in tests.
/**
 * @param {string | number} promptVersion
 * @param {any} value
 */
function validate(promptVersion, value) {
  const result = getSchema(promptVersion).safeParse(value);
  if (!result.success) throw new AiOutputError(promptVersion, result.error.issues.slice(0, 5));
  return result.data;
}

module.exports = { AiOutputError, getStats, resetStats, stats, validate };

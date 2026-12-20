const { estimateCostUsd } = require('./pricing');

// Per-call ledger (task 4): one row per provider attempt, whatever its outcome. In-process, bounded,
// so it can never grow without limit. costUsd is null when no price is configured for the provider
// (unknown is not free). Not persisted: durable accounting is a separate concern.
const MAX_ROWS = 1000;
/**
 * @type {any[]}
 */
let rows = [];

/**
 * @param {{ provider: any, model: any, outcome: any, tokensIn?: any, tokensOut?: any, latencyMs?: any, promptVersion: any }} param0
 */
function record({ provider, model, outcome, tokensIn = 0, tokensOut = 0, latencyMs = 0, promptVersion }) {
  rows.push({ at: Date.now(), provider, model, outcome, tokensIn, tokensOut, latencyMs, promptVersion, costUsd: estimateCostUsd(provider, tokensIn, tokensOut) });
  if (rows.length > MAX_ROWS) rows = rows.slice(-MAX_ROWS);
}

function totals() {
  const out = { calls: rows.length, tokensIn: 0, tokensOut: 0, latencyMs: 0, costUsd: 0, unpricedCalls: 0, byProvider: {} };
  for (const r of rows) {
    out.tokensIn += r.tokensIn; out.tokensOut += r.tokensOut; out.latencyMs += r.latencyMs;
    if (r.costUsd === null) out.unpricedCalls += 1; else out.costUsd += r.costUsd;
    const p = (/** @type {any} */ (out.byProvider)[r.provider] ||= { calls: 0, errors: 0 });
    p.calls += 1; if (r.outcome !== 'success') p.errors += 1;
  }
  return out;
}

module.exports = { record, totals, rows: () => [...rows], reset: () => { rows = []; } };

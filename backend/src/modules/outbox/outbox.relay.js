const { errorMessage } = require('../../lib/errorMessage');
const logger = require('../../config/logger');
const env = require('../../config/env');
const repo = require('./outbox.repository');

// Delivers outbox rows to their handler: { [type]: async ({ orgId, payload, rowId }) }. At least once: a handler runs again if the
// relay dies after it finished and before the row was marked sent, so handlers are idempotent (the application handler uses a
// dedupeKey). A failing row is retried with exponential backoff and parked as 'dead' after MAX_ATTEMPTS (it is kept, not lost).
const MAX_ATTEMPTS = 8;
const LEASE_MS = 30_000;
const backoffMs = (/** @type {number} */ attempts) => Math.min(60_000 * 2 ** (attempts - 1), 60 * 60_000);

/**
 * @param {{ [x: string]: any; }} handlers
 */
async function relayOnce(handlers, { now = () => new Date(), limit = 50, repository = repo } = {}) {
  const summary = { sent: 0, retried: 0, dead: 0, unknownType: 0 };
  for (let i = 0; i < limit; i++) {
    const row = await repository.claimDue(now(), LEASE_MS);
    if (!row) break;
    const handler = handlers[row.type];
    try {
      if (!handler) throw new Error(`no handler for outbox type ${row.type}`);
      await handler({ orgId: row.orgId, payload: row.payload, rowId: row._id });
      await repository.markSent(row._id, now());
      summary.sent += 1;
    } catch (err) {
      if (!handler) summary.unknownType += 1;
      if (row.attempts >= MAX_ATTEMPTS) {
        await repository.markDead(row._id, errorMessage(err));
        summary.dead += 1;
        logger.error('outbox: row parked as dead', { rowId: String(row._id), type: row.type, error: errorMessage(err) });
      } else {
        await repository.retryLater(row._id, new Date(now().getTime() + backoffMs(row.attempts)), errorMessage(err));
        summary.retried += 1;
      }
    }
  }
  return summary;
}

/**
 * @param {any} handlers
 */
function startOutboxRelay(handlers, { intervalMs = env.queue.sweepIntervalMs } = {}) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await relayOnce(handlers);
    } catch (err) {
      logger.error('outbox relay failed', { error: errorMessage(err) });
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}

module.exports = { relayOnce, startOutboxRelay, MAX_ATTEMPTS, backoffMs };

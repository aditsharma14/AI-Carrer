const env = require('../../config/env');
const logger = require('../../config/logger');

// The nightly demo reset: once per UTC day, at DEMO_RESET_HOUR_UTC (default 3), on one instance. "One instance" is a claim in Redis
// (SET NX with a day-long expiry), so several API or worker replicas cannot reset twice. Off entirely unless DEMO_MODE=true.
const CHECK_EVERY_MS = 60_000;

/**
 * @param {{ isEnabled: () => boolean, hourUtc: () => number, now: () => Date, reset: () => Promise<any>, claim: (key: string) => Promise<boolean>, log: { info: Function, error: Function } }} deps
 */
function createDemoScheduler({ isEnabled, hourUtc, now, reset, claim, log }) {
  async function tick() {
    if (!isEnabled()) return;
    const at = now();
    if (at.getUTCHours() !== hourUtc()) return;
    const key = `demo:reset:${at.toISOString().slice(0, 10)}`;
    try {
      if (!(await claim(key))) return;
      const result = await reset();
      log.info('demo.reset.scheduled', { key, ...result });
    } catch (err) {
      log.error('demo.reset failed', { key, error: err instanceof Error ? err.message : String(err) });
    }
  }

  function start() {
    const timer = setInterval(tick, CHECK_EVERY_MS);
    timer.unref();
    return { stop: () => clearInterval(timer) };
  }

  return { tick, start };
}

/** The real scheduler, wired to the demo service and to Redis. */
function startDemoScheduler() {
  const demo = require('./demo.service');
  const { cacheConnection } = require('../../config/redis');
  return createDemoScheduler({
    isEnabled: () => env.demo.enabled,
    hourUtc: () => env.demo.resetHourUtc,
    now: () => new Date(),
    reset: () => demo.reset(),
    claim: async (/** @type {string} */ key) => (await cacheConnection.set(key, '1', 'EX', 20 * 60 * 60, 'NX')) === 'OK',
    log: logger,
  }).start();
}

module.exports = { createDemoScheduler, startDemoScheduler };

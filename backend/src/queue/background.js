const logger = require('../config/logger');

// The queue workers and the sweeper as ONE unit with one stop(), so the same code runs in two places:
//   - `node src/worker.js` (a dedicated worker process, the default), and
//   - inside the API process when RUN_WORKER_IN_API=true (a host with no free background worker).
// `starters` are injectable so a test can prove start and stop without Redis.
/**
 * @param {{ starters?: any }} param0
 */
function startBackgroundWorkers({ starters } = {}) {
  const s = starters || {
    ai: () => require('./workers/aiWorker').startAiWorkers(),
    notification: () => require('./workers/notificationWorker').startNotificationWorkers(),
    analytics: () => require('./workers/analyticsWorker').startAnalyticsWorker(),
    sweeper: () => require('./sweeper').startSweeper(),
    outbox: () => require('../modules/outbox/outbox.relay').startOutboxRelay(require('../modules/outbox/outbox.handlers')),
    demo: () => require('../modules/demo/demoScheduler').startDemoScheduler(), // does nothing unless DEMO_MODE=true
  };
  const workers = [...s.ai(), ...s.notification(), s.analytics()];
  const sweeper = s.sweeper();
  const outbox = s.outbox ? s.outbox() : null;
  const demo = s.demo ? s.demo() : null;
  let stopped = false;
  return {
    workers,
    sweeper,
    outbox,
    queues: workers.map((w) => w.name),
    // worker.close() stops taking new jobs and waits for the job each worker is running, so a deploy does not kill a resume parse
    // half way. Safe to call twice.
    async stop() {
      if (stopped) return;
      stopped = true;
      sweeper.stop();
      outbox?.stop();
      demo?.stop();
      const results = await Promise.allSettled(workers.map((w) => w.close()));
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length) logger.error('some workers did not close cleanly', { count: failed.length });
      if (failed.length) throw failed[0].reason;
    },
  };
}

module.exports = { startBackgroundWorkers };

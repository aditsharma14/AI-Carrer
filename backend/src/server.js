const env = require('./config/env');
const logger = require('./config/logger');
const { connectDb, waitForIndexes, disconnectDb } = require('./config/db');
const { cacheConnection } = require('./config/redis');
const { queueConnection } = require('./queue/connection');
const { markShuttingDown } = require('./lib/health');
const { registerQueueDepth } = require('./lib/metrics');
const { registerShutdown } = require('./lib/shutdown');
const { startBackgroundWorkers } = require('./queue/background');
const { describeFeatures } = require('./lib/features');
const { apiShutdownSteps } = require('./lib/apiShutdown');
const app = require('./app');
const { applyServerLimits } = require('./lib/serverLimits');

async function start() {
  await connectDb();
  await waitForIndexes(); // unique indexes exist before the first request; a failed build stops the start (see config/db.js)

  // Queue backlog per state on /metrics. Registered here, not at import, so the
  // metrics module never needs Redis just to be loaded.
  registerQueueDepth(() => require('./queue/queues').queues);

  const server = app.listen(env.port, () => {
    logger.info('server started', { port: env.port, nodeEnv: env.nodeEnv });
    const { warnings, ...features } = describeFeatures(env);
    logger.info('features enabled', features); // names only, never a value
    warnings.forEach((warning) => logger.warn('production config notice', { notice: warning }));
  });

  applyServerLimits(server); // slow-client timeouts (R5)

  // RUN_WORKER_IN_API=true: the queue workers and the sweeper share this process (a host with no free background worker).
  const background = env.runWorkerInApi ? startBackgroundWorkers() : null;
  if (background) logger.info('queue workers started inside the API process', { queues: background.queues });

  // Order matters:
  //  1. /ready already returns 503 (onStart), so the load balancer stops
  //     sending new requests while we finish the in-flight ones.
  //  2. Pause briefly so the balancer notices before we stop accepting.
  //  3. server.close() stops accepting and waits for open requests to finish.
  //  4. Only then close the data connections those requests were using.
  registerShutdown({
    onStart: markShuttingDown,
    steps: apiShutdownSteps({ drainMs: env.shutdownDrainMs, server, background, disconnectDb, cacheConnection, queueConnection }),
  });
}

start().catch((err) => {
  logger.error('failed to start server', { error: err.message });
  process.exit(1);
});

// Separate process entrypoint from server.js — run as `node src/worker.js`
// (or `npm run worker`). Workers block waiting for jobs; with a dedicated worker
// that has no business sharing a process with the thing answering HTTP requests.
// (A host with no free background worker can run the same code inside the API
// instead: RUN_WORKER_IN_API=true, see queue/background.js and docs/DEPLOYMENT.md.)
const { connectDb, waitForIndexes, disconnectDb } = require('./config/db');
const logger = require('./config/logger');
const { cacheConnection } = require('./config/redis');
const { queueConnection } = require('./queue/connection');
const { registerShutdown } = require('./lib/shutdown');
const { startBackgroundWorkers } = require('./queue/background');

async function start() {
  await connectDb();
  await waitForIndexes(); // and before the first job is taken

  const background = startBackgroundWorkers();
  logger.info('worker process started', { queues: background.queues });

  // stop() waits for the job each worker is running, so a deploy doesn't kill a
  // resume parse half way (BullMQ would retry it, but that wastes an LLM call).
  registerShutdown({
    steps: [
      { name: 'workers', run: () => background.stop() },
      { name: 'mongodb', run: disconnectDb },
      { name: 'redis-cache', run: () => cacheConnection.quit() },
      { name: 'redis-queue', run: () => queueConnection.quit() },
    ],
  });
}

start().catch((err) => {
  logger.error('failed to start worker process', { error: err.message });
  process.exit(1);
});

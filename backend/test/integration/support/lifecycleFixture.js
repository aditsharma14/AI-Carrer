// A real child process for test/integration/lifecycle.test.js. It wires the REAL shutdown machinery (lib/shutdown, lib/apiShutdown,
// lib/health) to a slow route (FIXTURE_MODE=api) or to a real BullMQ worker with a slow processor (FIXTURE_MODE=worker), against the
// real MongoDB and Redis, so the test can send SIGTERM or SIGKILL mid-request and mid-job and count what was written.
const express = require('express');
const { Worker } = require('bullmq');
const env = require('../../../src/config/env');
const { connectDb, disconnectDb, mongoose } = require('../../../src/config/db');
const { cacheConnection, createConnection } = require('../../../src/config/redis');
const { queueConnection } = require('../../../src/queue/connection');
const { registerShutdown } = require('../../../src/lib/shutdown');
const { apiShutdownSteps } = require('../../../src/lib/apiShutdown');
const { readiness, markShuttingDown } = require('../../../src/lib/health');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const probe = () => mongoose.connection.collection('lifecycle_probe');
const say = (line) => process.stdout.write(`${line}\n`);

async function runApi() {
  const app = express();
  app.get('/ready', async (req, res) => {
    const result = await readiness();
    res.status(result.ready ? 200 : 503).json(result);
  });
  app.post('/work/:id', async (req, res) => {
    await sleep(Number(process.env.FIXTURE_WORK_MS) || 1500);
    await probe().insertOne({ _id: `work:${req.params.id}` });
    res.json({ ok: true });
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  registerShutdown({
    onStart: markShuttingDown,
    steps: apiShutdownSteps({ drainMs: env.shutdownDrainMs, server, background: null, disconnectDb, cacheConnection, queueConnection }),
  });
  say(`LISTENING ${server.address().port}`);
}

async function runWorker() {
  const queueName = process.env.FIXTURE_QUEUE;
  const worker = new Worker(
    queueName,
    async (job) => {
      await probe().updateOne({ _id: `${queueName}:started:${job.id}` }, { $inc: { n: 1 } }, { upsert: true });
      await sleep(Number(process.env.FIXTURE_WORK_MS) || 2000);
      await probe().updateOne({ _id: `${queueName}:done:${job.id}` }, { $inc: { n: 1 } }, { upsert: true });
    },
    { connection: createConnection(), concurrency: 1, lockDuration: 3000, stalledInterval: 1000 }
  );
  const workerConnection = worker.opts.connection;
  registerShutdown({
    steps: [
      { name: 'workers', run: () => worker.close() },
      { name: 'mongodb', run: disconnectDb },
      { name: 'redis-worker', run: () => workerConnection.quit() },
      { name: 'redis-cache', run: () => cacheConnection.quit() },
      { name: 'redis-queue', run: () => queueConnection.quit() },
    ],
  });
  await worker.waitUntilReady();
  say('WORKER READY');
}

connectDb()
  .then(() => (process.env.FIXTURE_MODE === 'worker' ? runWorker() : runApi()))
  .catch((err) => {
    process.stderr.write(`fixture failed: ${err.message}\n`);
    process.exit(1);
  });

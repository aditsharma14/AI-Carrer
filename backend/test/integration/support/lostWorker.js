// A real worker process for the lease tests (leaseHeartbeat.test.js): a BullMQ worker on the ats-score queue running the real runAiJob.
// MODE=die    the handler kills this process (SIGKILL) as soon as it receives a job, so the worker is lost mid-job on EVERY delivery
// MODE=ok     the handler returns a result
// It prints one line per event so the test can count deliveries. Short lock and stall intervals make BullMQ notice a dead worker in
// about a second instead of half a minute; nothing else differs from src/worker.js.
const path = require('node:path');
const { Worker } = require('bullmq');
const { connectDb } = require('../../../src/config/db');
const { queueConnection } = require('../../../src/queue/connection');
const { runAiJob } = require('../../../src/queue/runAiJob');

(async () => {
  await connectDb();
  const mode = process.env.LOST_WORKER_MODE || 'ok';
  const handler = async () => {
    process.stdout.write(`HANDLER ${process.pid}\n`);
    if (mode === 'die') process.kill(process.pid, 'SIGKILL');
    return { score: 7, by: path.basename(__filename) };
  };
  const worker = new Worker('ats-score', runAiJob('ats-score', handler), { connection: queueConnection, concurrency: 1, lockDuration: 1500, stalledInterval: 500 });
  await worker.waitUntilReady();
  process.stdout.write('READY\n');
})().catch((err) => {
  process.stderr.write(`${err.stack}\n`);
  process.exit(1);
});

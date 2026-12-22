// Round 1 audit: can a slow but LIVING worker lose its job? Real Mongo (27117), real Redis (6380), real BullMQ worker,
// real runAiJob + sweeper + repository. Lease shortened to 3 s so the "slow job" takes 8 s instead of 10+ minutes.
// Run: node docs/audit/round-1/B/sweeper-slow-worker-probe.js
const path = require('node:path');
const backend = path.resolve(__dirname, '../../../../backend');
Object.assign(process.env, { NODE_ENV: 'test', MONGODB_URI: 'mongodb://localhost:27117/audit_sweeper?directConnection=true',
  JWT_ACCESS_SECRET: 'x'.repeat(32), JWT_REFRESH_SECRET: 'y'.repeat(32), REDIS_HOST: 'localhost', REDIS_PORT: '6380',
  AI_PROVIDER: 'stub', EMBEDDING_PROVIDER: 'stub', EMAIL_PROVIDER: 'dev', LOG_LEVEL: 'error', AI_JOB_LEASE_MS: '3000' });
const req = (p) => require(path.join(backend, p));
const mongoose = req('node_modules/mongoose');
const { Worker } = req('node_modules/bullmq');
(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  await mongoose.connection.dropDatabase();
  const { queueConnection } = req('src/queue/connection');
  const { queues, bullJobId } = req('src/queue/queues');
  const { runAiJob } = req('src/queue/runAiJob');
  const { sweepOnce } = req('src/queue/sweeper');
  const orgId = new mongoose.Types.ObjectId();
  const coll = mongoose.connection.collection('aijobs');
  const now = new Date();
  const { insertedId } = await coll.insertOne({ orgId, type: 'ats-score', status: 'queued', payload: { v: 1 }, attempts: 0, createdAt: now, updatedAt: now });
  const id = bullJobId(insertedId);
  await queues['ats-score'].obliterate({ force: true });
  await queues['ats-score'].add('score', { v: 1, aiJobId: String(insertedId), orgId: String(orgId) }, { jobId: id });

  let started = 0, finished = 0;
  const t0 = Date.now(); const at = () => String(Date.now() - t0).padStart(6);
  const worker = new Worker('ats-score', runAiJob('ats-score', async () => { started++; console.log(at(), 'handler START #' + started); await new Promise((r) => setTimeout(r, 8000)); finished++; console.log(at(), 'handler END   #' + finished); return { score: 1 }; }), { connection: queueConnection, concurrency: 5 });
  const row = async () => (await coll.findOne({ _id: insertedId }));
  const sweeps = [];
  for (let i = 0; i < 14; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = await sweepOnce({ olderThanMs: 1000, leaseMs: 3000 });
    const r = await row(); const bj = await queues['ats-score'].getJob(id); const st = bj ? await bj.getState() : 'none';
    console.log(at(), `sweep ${JSON.stringify(s)} | row.status=${r.status} attempts=${r.attempts} | bull=${st} | handler started=${started} finished=${finished}`);
  }
  const r = await row();
  console.log('\nFINAL row:', JSON.stringify({ status: r.status, attempts: r.attempts, result: r.result, lastError: r.lastError }));
  console.log(`handler executions: started ${started}, finished ${finished}`);
  await worker.close(); await queues['ats-score'].obliterate({ force: true }).catch(() => {});
  await mongoose.connection.dropDatabase(); await mongoose.disconnect(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

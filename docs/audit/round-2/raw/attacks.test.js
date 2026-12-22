// Round 2 attacks on the round 1 lease fixes. Run from backend/ with:
//   npx vitest run --config ../docs/audit/round-2/raw/vitest.attacks.config.mjs
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';
const B = 'C:/MyCode/AI-Carrer/backend/';
const require = createRequire(B + 'x.js');
const { startHarness } = require(B + 'test/integration/support/harness');
const { createUserWithOrg } = require(B + 'test/integration/support/factories');
import fs from 'node:fs';
const out = (...a) => fs.appendFileSync('C:/MyCode/AI-Carrer/docs/audit/round-2/raw/attacks-results.txt', a.join(' ') + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('round 2 attacks', { timeout: 120000 }, () => {
  let h, env, jobs, queues, sweepOnce, runAiJob, org, user, bullJobId, addBounded, resumeRepository, uploadedFileRepository, createReplay;
  const coll = (n) => h.mongoose.connection.collection(n);
  beforeAll(async () => {
    h = await startHarness();
    ({ queues, bullJobId, addBounded } = require(B + 'src/queue/queues'));
    ({ sweepOnce } = require(B + 'src/queue/sweeper'));
    ({ runAiJob } = require(B + 'src/queue/runAiJob'));
    jobs = require(B + 'src/modules/aiJobs/aiJob.repository');
    env = require(B + 'src/config/env');
    resumeRepository = require(B + 'src/modules/resumes/resume.repository');
    uploadedFileRepository = require(B + 'src/modules/resumes/uploadedFile.repository');
    ({ createReplay } = require(B + 'src/queue/replay'));
  });
  beforeEach(async () => {
    await h.reset();
    for (const q of Object.values(queues)) await q.obliterate({ force: true }).catch(() => {});
    const o = await createUserWithOrg(h.mongoose, { role: 'seeker' });
    org = o.organization.id; user = o.user.id;
  });
  afterAll(async () => { await h.stop(); });

  it('ATTACK 1: a handler that never returns is kept alive by the heartbeat and never recovered', async () => {
    Object.assign(env.queue, { leaseMs: 900, heartbeatMs: 300, maxReclaims: 3 });
    const row = await jobs.create({ orgId: org, type: 'ats-score', createdBy: user, payload: { v: 1 } });
    const proc = runAiJob('ats-score', () => new Promise(() => {})); // hangs forever, event loop alive
    proc({ data: { aiJobId: String(row._id), orgId: String(org), v: 1 }, opts: { attempts: 3 }, attemptsMade: 0 }); // not awaited
    const seen = [];
    for (let i = 0; i < 10; i++) {
      await sleep(1000);
      const s = await sweepOnce({ olderThanMs: 300, leaseMs: 900 });
      const r = await coll('aijobs').findOne({ _id: row._id });
      seen.push({ t: i + 1, status: r.status, reclaims: r.reclaims, ageMs: Date.now() - r.updatedAt.getTime(), reclaimedBySweeper: s.reclaimed });
    }
    out('ATTACK1', JSON.stringify(seen));
    expect(seen.every((x) => x.status === 'processing' && x.reclaims === 0)).toBe(true); // documents the behaviour: unbounded
  });

  it('ATTACK 2: a resume parse stopped by the sweeper cannot be replayed: its file was deleted by the cleanup', async () => {
    const resume = await resumeRepository.createResume(org, user, { title: 'cv.pdf', source: 'upload', status: 'processing' });
    const file = await uploadedFileRepository.create(org, { ownerUserId: user, mimetype: 'application/pdf', size: 4, data: Buffer.from('%PDF') });
    const row = await jobs.create({ orgId: org, type: 'resume-parse', createdBy: user, payload: { v: 1, resumeId: String(resume._id), userId: String(user), fileId: String(file._id), mimetype: 'application/pdf' } });
    await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'processing', claimToken: 't', reclaims: 3, updatedAt: new Date(Date.now() - 120000) } });
    await sweepOnce({ leaseMs: 30000, maxReclaims: 3, olderThanMs: 3600000 });
    const afterStop = { job: (await coll('aijobs').findOne({ _id: row._id })).status, resume: (await coll('resumes').findOne({ _id: resume._id })).status, fileExists: !!(await coll('uploadedfiles').findOne({ _id: file._id })) };
    const { AI_JOB_ROUTES } = require(B + 'src/queue/queues');
    const replay = createReplay({ repository: jobs, queues, routes: AI_JOB_ROUTES, addBounded, bullJobId, markFailed: jobs.markFailed });
    const summary = await replay({ orgId: org, apply: true });
    const { Worker } = require('bullmq');
    const { queueConnection } = require(B + 'src/queue/connection');
    const processResumeParse = require(B + 'src/queue/processors/resumeParse.processor');
    // run the real worker for the queue for a few seconds
    const w = new Worker('resume-parse', processResumeParse, { connection: queueConnection, concurrency: 1 });
    await sleep(6000);
    await w.close();
    const afterReplay = { job: await coll('aijobs').findOne({ _id: row._id }, { projection: { status: 1, error: 1, lastError: 1, attempts: 1 } }), resume: (await coll('resumes').findOne({ _id: resume._id })).status, versions: await coll('resumeversions').countDocuments({}) };
    out('ATTACK2', JSON.stringify({ afterStop, summary, afterReplay }));
  });

  it('ATTACK 3: how many times is the worker lost before the stop, against the message', async () => {
    const row = await jobs.create({ orgId: org, type: 'ats-score', createdBy: user, payload: { v: 1 } });
    let losses = 0, final = null;
    for (let i = 0; i < 10 && !final; i++) {
      const c = await jobs.claim(org, row._id, { leaseMs: 1000, maxReclaims: 3 });
      expect(c).toBeTruthy(); losses += 1; // the worker "dies" here
      await coll('aijobs').updateOne({ _id: row._id }, { $set: { updatedAt: new Date(Date.now() - 5000) } });
      const s = await sweepOnce({ olderThanMs: 3600000, leaseMs: 1000, maxReclaims: 3 });
      final = (await coll('aijobs').findOne({ _id: row._id }));
      if (final.status !== 'failed_needs_review') final = null;
    }
    out('ATTACK3', JSON.stringify({ workersLostBeforeStop: losses, error: final.error, reclaims: final.reclaims }));
  });

  it('ATTACK 4: two concurrent takeovers of one expired claim; only one may win', async () => {
    const row = await jobs.create({ orgId: org, type: 'ats-score', createdBy: user, payload: { v: 1 } });
    await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'processing', claimToken: 'old', updatedAt: new Date(Date.now() - 60000) } });
    const rs = await Promise.all(Array.from({ length: 20 }, () => jobs.claim(org, row._id, { leaseMs: 1000, maxReclaims: 3 })));
    const won = rs.filter(Boolean).length;
    // and the sweeper racing the worker takeover
    out('ATTACK4', JSON.stringify({ claimWinners: won, reclaims: (await coll('aijobs').findOne({ _id: row._id })).reclaims }));
    expect(won).toBe(1);
  });

  it('ATTACK 5: a claimToken that is an operator object matches any claim', async () => {
    const row = await jobs.create({ orgId: org, type: 'ats-score', createdBy: user, payload: { v: 1 } });
    const c = await jobs.claim(org, row._id, { leaseMs: 1000 });
    let outv;
    try { outv = await jobs.complete(org, row._id, { x: 1 }, { $ne: 'zzz' }); } catch (e) { out = 'threw ' + e.name; }
    out('ATTACK5', JSON.stringify({ result: outv && outv.status ? outv.status : outv }));
  });

  it('ATTACK 6: stale handler finishing after its claim moved on writes nothing in the row, but its onDone/side effects', async () => {
    Object.assign(env.queue, { leaseMs: 900, heartbeatMs: 300 });
    const row = await jobs.create({ orgId: org, type: 'ats-score', createdBy: user, payload: { v: 1 } });
    let onDone = 0;
    const proc = runAiJob('ats-score', async () => { await sleep(2500); return { by: 'stale' }; }, { onDone: async () => { onDone += 1; } });
    const p = proc({ data: { aiJobId: String(row._id), orgId: String(org), v: 1 }, opts: { attempts: 3 }, attemptsMade: 0 });
    await sleep(500);
    // a newer claim takes over by force (as a sweeper reclaim + new worker would)
    await coll('aijobs').updateOne({ _id: row._id }, { $set: { claimToken: 'newer' } });
    await p;
    const r = await coll('aijobs').findOne({ _id: row._id });
    out('ATTACK6', JSON.stringify({ status: r.status, claimToken: r.claimToken, result: r.result, onDone }));
    expect(onDone).toBe(0);
    expect(r.status).toBe('processing');
  });
});

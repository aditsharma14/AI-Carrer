import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');

// OPS-01: when Redis goes away the API must keep answering. This test STOPS the
// Redis server mid-run, so it cannot share a run with the other integration files
// (they need Redis). It has its own config and npm script, runs as the LAST step of
// the CI integration job, and refuses to run unless INTEGRATION_ALLOW_REDIS_SHUTDOWN=1,
// so nobody can take down a Redis they care about by accident.
//
//   npm run test:integration:redis-down
//
// What it proves, in order, over real HTTP:
//   1. Control, Redis up: /ready is 200, a seeker match is computed and cached, an
//      ATS-score request is accepted (202) and leaves a queued AiJob.
//   2. SHUTDOWN NOSAVE is sent to the real Redis and the app's own connections notice.
//   3. Redis down: the liveness probe still answers; readiness reports 503; an AI
//      cache MISS is computed and answered (200) quickly instead of hanging; an
//      enqueue answers 503 SERVICE_UNAVAILABLE quickly, and the AiJob row it created
//      is marked failed (status failed_needs_review), not left queued forever.

const PASSWORD = 'correct-horse-battery';
// Slower than a healthy request, far faster than "never": the cache fails in about
// a millisecond and the enqueue is bounded by QUEUE_ENQUEUE_TIMEOUT_MS (default 3 s).
const PROMPT_MS = 5000;

describe('OPS-01: the API degrades instead of hanging when Redis stops', () => {
  let harness;
  let seekerToken;
  let seekerOrgId;
  let seekerId;
  let resumeId;
  let jobUp; // job used while Redis is up
  let jobDown; // a different job, so its cache key has never been stored
  let aiJobs;

  beforeAll(async () => {
    if (process.env.INTEGRATION_ALLOW_REDIS_SHUTDOWN !== '1') {
      throw new Error(
        'This test shuts the Redis server down. Set INTEGRATION_ALLOW_REDIS_SHUTDOWN=1 only against a disposable Redis (the CI service container).'
      );
    }
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    aiJobs = m.connection.collection('aijobs');

    const recruiter = await createUserWithOrg(m, { name: 'Recruiter R' });
    const seeker = await createUserWithOrg(m, { role: 'seeker', password: PASSWORD, name: 'Seeker S' });
    seekerOrgId = seeker.organization.id;
    seekerId = seeker.user.id;

    const version = await insertRaw(m, 'ResumeVersion', {
      orgId: seekerOrgId,
      resumeId: null,
      rawText: 'Backend engineer. Go, Node.js, MongoDB.',
      structuredData: { summary: 'Backend engineer', skills: ['go', 'node.js'], experience: [], education: [] },
      security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
    });
    const resume = await insertRaw(m, 'Resume', {
      orgId: seekerOrgId,
      userId: seekerId,
      title: 'My resume',
      source: 'manual',
      status: 'parsed',
      currentVersionId: version._id,
    });
    await m.model('ResumeVersion').collection.updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    resumeId = String(resume._id);

    const openJob = (title) =>
      insertRaw(m, 'Job', {
        orgId: recruiter.organization.id,
        createdBy: recruiter.user.id,
        title,
        location: 'Remote',
        employmentType: 'full_time',
        description: `${title}: build and run backend services`,
        requirements: { skills: ['go'] },
        status: 'open',
        applicantCount: 0,
      });
    jobUp = await openJob('Backend Engineer (up)');
    jobDown = await openJob('Backend Engineer (down)');

    const login = await harness.request('POST', '/auth/login', { body: { email: seeker.user.email, password: PASSWORD } });
    expect(login.status).toBe(200);
    seekerToken = login.body.accessToken;
  });

  afterAll(async () => {
    // Redis is gone, so a clean quit can hang; do not let teardown hold the run.
    await Promise.race([harness?.stop().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 8000))]);
  });

  const asSeeker = (method, path, opts = {}) => harness.request(method, path, { token: seekerToken, orgId: seekerOrgId, ...opts });

  it('control, Redis up: ready, a match is computed, an ATS request is accepted and queued', async () => {
    const ready = await harness.request('GET', '/ready', { root: true });
    expect(ready.status).toBe(200);

    const match = await asSeeker('GET', `/jobs/${jobUp._id}/match`);
    expect(match.status).toBe(200);
    expect(match.body.matchScore).toEqual(expect.any(Number));

    const ats = await asSeeker('POST', `/resumes/${resumeId}/ats-score`, { body: {} });
    expect(ats.status).toBe(202);
    const queued = await aiJobs.findOne({ _id: new harness.mongoose.Types.ObjectId(ats.body.jobId) });
    expect(queued.status).toBe('queued');
  });

  it('stops the real Redis server and the app notices', async () => {
    const Redis = require('ioredis');
    const killer = new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT) || 6379,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null, // do not reconnect to the server we are about to stop
    });
    // The server closes the socket instead of replying, so an error here is expected.
    await killer.call('SHUTDOWN', 'NOSAVE').catch(() => {});
    killer.disconnect();

    const { cacheConnection } = require('../../src/config/redis');
    const { queueConnection } = require('../../src/queue/connection');
    const deadline = Date.now() + 20_000;
    while ((cacheConnection.status === 'ready' || queueConnection.status === 'ready') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(cacheConnection.status).not.toBe('ready');
    expect(queueConnection.status).not.toBe('ready');
  });

  it('Redis down: liveness still answers and readiness reports the failure', async () => {
    const health = await harness.request('GET', '/health', { root: true });
    expect(health.status).toBe(200);

    const ready = await harness.request('GET', '/ready', { root: true });
    expect(ready.status).toBe(503);
    expect(ready.body.checks.find((c) => c.name === 'redis').ok).toBe(false);
    expect(ready.body.checks.find((c) => c.name === 'mongodb').ok).toBe(true);
  });

  it('Redis down: an AI cache miss is computed and answered, quickly, not hung', async () => {
    const started = Date.now();
    const match = await asSeeker('GET', `/jobs/${jobDown._id}/match`);
    const elapsed = Date.now() - started;

    expect(match.status).toBe(200);
    expect(match.body.matchScore).toEqual(expect.any(Number));
    expect(match.body.job.title).toBe('Backend Engineer (down)');
    expect(elapsed).toBeLessThan(PROMPT_MS);
  });

  it('Redis down: an enqueue answers 503 quickly and the AiJob is marked failed, not left queued', async () => {
    const before = await aiJobs.countDocuments({});
    const started = Date.now();
    const ats = await asSeeker('POST', `/resumes/${resumeId}/ats-score`, { body: {} });
    const elapsed = Date.now() - started;

    expect(ats.status).toBe(503);
    expect(ats.body.code).toBe('SERVICE_UNAVAILABLE');
    expect(elapsed).toBeLessThan(PROMPT_MS);

    // Exactly one new AiJob, and it is failed rather than "queued" forever.
    expect(await aiJobs.countDocuments({})).toBe(before + 1);
    const newest = await aiJobs.find({}).sort({ createdAt: -1 }).limit(1).next();
    expect(newest.status).toBe('failed_needs_review');
    expect(newest.error).toBe('Could not start background processing');
  });

  // SEC-05: the limiter's store lives in Redis, and a limiter must not take the API down with it.
  it('Redis down: the Redis-backed rate limiter fails OPEN, quickly, instead of refusing or hanging', async () => {
    const express = require('express');
    const rateLimitTier = require('../../src/middleware/rateLimit.middleware');
    const RedisRateLimitStore = require('../../src/middleware/redisRateLimitStore');
    const { cacheConnection } = require('../../src/config/redis');

    const app = express();
    app.use(rateLimitTier('general', { limit: 2, store: new RedisRateLimitStore({ client: () => cacheConnection, prefix: 'rl:down:' }) }));
    app.get('/ping', (req, res) => res.json({ ok: true }));
    const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    try {
      const url = `http://127.0.0.1:${server.address().port}/ping`;
      const started = Date.now();
      const statuses = [];
      for (let i = 0; i < 6; i += 1) statuses.push((await fetch(url)).status); // limit is 2
      expect(statuses).toEqual([200, 200, 200, 200, 200, 200]);
      expect(Date.now() - started).toBeLessThan(PROMPT_MS);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});

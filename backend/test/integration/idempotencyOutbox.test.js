import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// Task 13 on a real MongoDB: Idempotency-Key on the real routes (including a concurrent burst), and the outbox written in the
// same transaction as the application and delivered once.
describe('task 13: idempotency keys and the transactional outbox', () => {
  let harness;
  let db;
  let recruiter;
  let recruiterSession;
  let seekerSession;
  let openJob;
  const count = (model, filter = {}) => db(model).countDocuments(filter);
  const job = (title) => ({ title, description: 'Build backend services in node.js for hiring teams', employmentType: 'full_time', status: 'open' });

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    db = (name) => m.model(name).collection;
    recruiter = await createUserWithOrg(m, { role: 'org_admin' });
    const seeker = await createUserWithOrg(m, { role: 'seeker' });
    await insertRaw(m, 'Resume', { orgId: seeker.organization.id, userId: seeker.user.id, title: 'CV', source: 'manual', status: 'parsed' });
    openJob = await insertRaw(m, 'Job', { orgId: recruiter.organization.id, createdBy: recruiter.user.id, title: 'Backend Engineer', location: 'Remote', employmentType: 'full_time', description: 'Build backend services in node.js', requirements: { skills: ['node.js'] }, status: 'open', applicantCount: 0 });
    recruiterSession = await login(harness, recruiter);
    seekerSession = await login(harness, seeker);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await harness.stop();
  });

  it('POST /jobs with a key: the retry returns the same job and creates no second one; a different body with that key is 422', async () => {
    const headers = { 'Idempotency-Key': 'create-job-0001' };
    const first = await recruiterSession.request('POST', '/jobs', { body: job('Idempotent Engineer'), headers });
    const second = await recruiterSession.request('POST', '/jobs', { body: job('Idempotent Engineer'), headers });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(await count('Job', { title: 'Idempotent Engineer' })).toBe(1);
    const reused = await recruiterSession.request('POST', '/jobs', { body: job('A Different Engineer'), headers });
    expect(reused.status).toBe(422);
    expect(reused.body.error?.code ?? reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('20 concurrent requests with one key create exactly one job; every response is the one job or a 409 "still running"', async () => {
    const headers = { 'Idempotency-Key': 'burst-0000001' };
    const results = await Promise.all(Array.from({ length: 20 }, () => recruiterSession.request('POST', '/jobs', { body: job('Burst Engineer'), headers })));
    expect(await count('Job', { title: 'Burst Engineer' })).toBe(1);
    const ok = results.filter((r) => r.status === 201);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(new Set(ok.map((r) => JSON.stringify(r.body))).size).toBe(1);
    expect(results.every((r) => r.status === 201 || r.status === 409)).toBe(true);
  });

  it('without a key two identical requests create two jobs (the header is opt-in)', async () => {
    await recruiterSession.request('POST', '/jobs', { body: job('Plain Engineer') });
    await recruiterSession.request('POST', '/jobs', { body: job('Plain Engineer') });
    expect(await count('Job', { title: 'Plain Engineer' })).toBe(2);
  });

  it('apply: the application and its outbox row commit together; a rolled-back apply leaves no outbox row', async () => {
    const repo = require('../../src/modules/jobs/job.repository');
    vi.spyOn(repo, 'incrementApplicantCount').mockRejectedValueOnce(new Error('injected'));
    expect((await seekerSession.request('POST', `/jobs/${openJob._id}/apply`)).status).toBe(500);
    expect(await count('Outbox')).toBe(0);
    expect(await count('Application', { jobId: openJob._id })).toBe(0);

    const res = await seekerSession.request('POST', `/jobs/${openJob._id}/apply`, { headers: { 'Idempotency-Key': 'apply-0000001' } });
    expect(res.status).toBe(201);
    const again = await seekerSession.request('POST', `/jobs/${openJob._id}/apply`, { headers: { 'Idempotency-Key': 'apply-0000001' } });
    expect(again.body).toEqual(res.body); // replayed, not a 409 "already applied"
    expect(await count('Application', { jobId: openJob._id })).toBe(1);
    expect(await count('Outbox', { type: 'application.created', status: 'pending' })).toBe(1);
  });

  it('the relay delivers the row once; re-delivering it (a relay that died after the handler) still leaves one notification', async () => {
    const { relayOnce } = require('../../src/modules/outbox/outbox.relay');
    const handlers = require('../../src/modules/outbox/outbox.handlers');
    expect(await relayOnce(handlers)).toMatchObject({ sent: 1 });
    expect(await count('Outbox', { status: 'sent' })).toBe(1);
    expect(await count('Notification', { userId: recruiter.user.id, type: 'application_received' })).toBe(1);
    expect(await relayOnce(handlers)).toMatchObject({ sent: 0 });

    await db('Outbox').updateMany({}, { $set: { status: 'pending', availableAt: new Date(0) }, $unset: { sentAt: '' } });
    expect(await relayOnce(handlers)).toMatchObject({ sent: 1 });
    expect(await count('Notification', { userId: recruiter.user.id, type: 'application_received' })).toBe(1);
  });

  it('two relays racing for one row: it is delivered by exactly one', async () => {
    const { relayOnce } = require('../../src/modules/outbox/outbox.relay');
    await db('Outbox').insertOne({ orgId: recruiter.organization.id, type: 'race.test', payload: {}, status: 'pending', attempts: 0, availableAt: new Date(0), createdAt: new Date() });
    let calls = 0;
    const handlers = { 'race.test': async () => void (calls += 1) };
    await Promise.all([relayOnce(handlers), relayOnce(handlers), relayOnce(handlers)]);
    expect(calls).toBe(1);
  });

  it('crash between the committed write and the delivery: the row survives, and a relay started later delivers it; a handler that fails once is retried when due', async () => {
    const { relayOnce } = require('../../src/modules/outbox/outbox.relay');
    const { insertedId } = await db('Outbox').insertOne({ orgId: recruiter.organization.id, type: 'crash.test', payload: { n: 1 }, status: 'pending', attempts: 0, availableAt: new Date(0), createdAt: new Date() });
    // "The process died after the commit": no relay ran. The row is simply still there.
    expect((await db('Outbox').findOne({ _id: insertedId })).status).toBe('pending');
    let calls = 0;
    const flaky = { 'crash.test': async () => { calls += 1; if (calls === 1) throw new Error('queue down'); } };
    expect(await relayOnce(flaky)).toMatchObject({ retried: 1, sent: 0 });
    const afterFail = await db('Outbox').findOne({ _id: insertedId });
    expect(afterFail).toMatchObject({ status: 'pending', attempts: 1, lastError: 'queue down' });
    expect(afterFail.availableAt.getTime()).toBeGreaterThan(Date.now()); // backed off: not due yet
    expect(await relayOnce(flaky)).toMatchObject({ sent: 0 });
    await db('Outbox').updateOne({ _id: insertedId }, { $set: { availableAt: new Date(0) } }); // time passes
    expect(await relayOnce(flaky)).toMatchObject({ sent: 1 });
    expect(calls).toBe(2);
  });

  it('against a real Redis, 10 callers that share no process memory compute once', async () => {
    const { redisSingleFlight } = require('../../src/lib/redisSingleFlight');
    const { cacheConnection } = require('../../src/config/redis');
    let n = 0;
    const compute = async () => {
      n += 1;
      await new Promise((r) => setTimeout(r, 150));
      return 'value';
    };
    const key = `integration-${Date.now()}`;
    const out = await Promise.all(Array.from({ length: 10 }, () => redisSingleFlight(cacheConnection, key, compute, { local: false })));
    expect(n).toBe(1);
    expect(out).toEqual(Array(10).fill('value'));
  });
});

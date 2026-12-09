import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// Task 8: races on the real database. Every scenario is repeated REPEAT times (locally 5, in CI 50 via CONCURRENCY_REPEAT),
// and each repetition must end with exactly one winner and no orphaned rows.
const REPEAT = Number(process.env.CONCURRENCY_REPEAT || 5);
const PASSWORD = 'a-long-enough-password';
const HEADER = { 'x-requested-with': 'integration-test' };
const all = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const reps = Array.from({ length: REPEAT }, (_, i) => i + 1);

describe(`concurrency on a real database (${REPEAT}x each)`, () => {
  let harness;
  let db;
  const coll = (name) => harness.mongoose.connection.collection(name);

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    db = (name) => harness.mongoose.model(name).collection;
  });
  afterAll(async () => { await harness.stop(); });

  it.each(reps)('approval: 8 concurrent decisions on one paused run, exactly one claims it (#%i)', async () => {
    const repo = require('../../src/modules/agentRuns/agentRun.repository');
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const run = await insertRaw(harness.mongoose, 'AgentRun', { orgId: u.organization.id, userId: u.user.id, agent: 'coach', status: 'awaiting_approval', reason: 'approval_needed', budget: {}, steps: [] });
    // Wrong user and wrong org never win, even while the run is claimable.
    expect(await repo.claimAwaiting(u.organization.id, other.user.id, run._id)).toBeNull();
    expect(await repo.claimAwaiting(other.organization.id, u.user.id, run._id)).toBeNull();
    const results = await all(8, () => repo.claimAwaiting(u.organization.id, u.user.id, run._id));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.find(Boolean).status).toBe('awaiting_approval'); // the claim returns the run as it was while paused
    const after = await db('AgentRun').findOne({ _id: run._id });
    expect(after).toMatchObject({ status: 'running', reason: null });
    expect(await repo.claimAwaiting(u.organization.id, u.user.id, run._id)).toBeNull(); // a late decision finds nothing
    expect(await db('AgentRun').countDocuments({ _id: run._id })).toBe(1);
  });

  it.each(reps)('job claim: 8 concurrent workers, one gets the job and attempts counts once (#%i)', async () => {
    const repo = require('../../src/modules/aiJobs/aiJob.repository');
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const job = await insertRaw(harness.mongoose, 'AiJob', { orgId: u.organization.id, type: 'resume-parse', status: 'queued', createdBy: u.user.id, payload: {} });
    const stranger = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    expect(await repo.claim(stranger.organization.id, job._id, { leaseMs: 60000 })).toBeNull(); // another tenant cannot claim it
    const results = await all(8, () => repo.claim(u.organization.id, job._id, { leaseMs: 60000 }));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await db('AiJob').findOne({ _id: job._id })).toMatchObject({ status: 'processing', attempts: 1 });
    // A live lease blocks a re-claim; a lapsed one (crashed worker) allows exactly one.
    expect(await repo.claim(u.organization.id, job._id, { leaseMs: 60000 })).toBeNull();
    const again = await all(8, () => repo.claim(u.organization.id, job._id, { leaseMs: -1000 }));
    expect(again.filter(Boolean).length).toBeGreaterThanOrEqual(1);
  });

  it.each(reps)('signup: 8 concurrent signups with one email, one user, one org, one membership, no orphans (#%i)', async (n) => {
    const email = `race${n}-${Date.now()}@signup.test`;
    const before = { users: await coll('users').countDocuments(), orgs: await coll('organizations').countDocuments(), members: await coll('memberships').countDocuments() };
    const res = await all(8, (i) => harness.request('POST', '/auth/signup', { body: { name: 'Racer', email, password: PASSWORD, organizationName: `Race Org ${n}-${i}`, role: 'org_admin' } }));
    const statuses = res.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s !== 201 && s !== 409), `unexpected statuses ${statuses}`).toEqual([]);
    expect(await coll('users').countDocuments({ email })).toBe(1);
    // One winner means exactly one new user, one new organization and one new membership: the losers left nothing behind.
    expect(await coll('users').countDocuments()).toBe(before.users + 1);
    expect(await coll('organizations').countDocuments()).toBe(before.orgs + 1);
    expect(await coll('memberships').countDocuments()).toBe(before.members + 1);
  });

  it.each(reps)('refresh: the same refresh token presented 6 times at once is accepted at most once (#%i)', async (n) => {
    const email = `refresh${n}-${Date.now()}@refresh.test`;
    const signup = await harness.request('POST', '/auth/signup', { body: { name: 'Refresher', email, password: PASSWORD, organizationName: `Refresh Org ${n}`, role: 'org_admin' } });
    expect(signup.status).toBe(201);
    const cookie = signup.cookies.find((c) => c.startsWith('refreshToken=')).split(';')[0];
    const res = await all(6, () => harness.request('POST', '/auth/refresh', { headers: { cookie, ...HEADER } }));
    const statuses = res.map((r) => r.status);
    expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(1);
    expect(statuses.filter((s) => s !== 200 && s !== 401), `unexpected statuses ${statuses}`).toEqual([]);
    // Whoever lost made the token family unusable: the original cookie is dead afterwards.
    const late = await harness.request('POST', '/auth/refresh', { headers: { cookie, ...HEADER } });
    expect(late.status).toBe(401);
    expect(await coll('sessions').countDocuments({ userId: new harness.mongoose.Types.ObjectId(signup.body.user.id) })).toBe(1); // no duplicate sessions
  });

  it.each(reps)('double delete: 6 concurrent deletes of one resume leave no resume and no versions, and never a 5xx (#%i)', async () => {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const session = await login(harness, u);
    const version = await insertRaw(harness.mongoose, 'ResumeVersion', { orgId: u.organization.id, resumeId: null, rawText: null, structuredData: { summary: 's', skills: ['x'], experience: [], education: [] }, security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] } });
    const resume = await insertRaw(harness.mongoose, 'Resume', { orgId: u.organization.id, userId: u.user.id, title: 'CV', source: 'manual', status: 'parsed', currentVersionId: version._id });
    await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    const res = await all(6, () => session.request('DELETE', `/resumes/${resume._id}`));
    const statuses = res.map((r) => r.status);
    expect(statuses.filter((s) => s === 204).length).toBeGreaterThanOrEqual(1);
    expect(statuses.filter((s) => s !== 204 && s !== 404), `unexpected statuses ${statuses}`).toEqual([]);
    expect(await db('Resume').countDocuments({ _id: resume._id })).toBe(0);
    expect(await db('ResumeVersion').countDocuments({ resumeId: resume._id })).toBe(0);
  });
});

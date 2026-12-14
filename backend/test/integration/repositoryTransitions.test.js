import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');

// T4: every function of the job and agent-run repositories, against the real database, asserting the stored row (not just the return
// value) and that another tenant can never see or change it. The claims-path mutation run uses this file too, so a mutant in any of
// these functions has a test that can kill it.
describe('job and agent-run repositories: every transition, on a real database', () => {
  let harness;
  const coll = (name) => harness.mongoose.connection.collection(name);
  const jobs = () => require('../../src/modules/aiJobs/aiJob.repository');
  const runs = () => require('../../src/modules/agentRuns/agentRun.repository');
  const newJob = (u, fields = {}) => insertRaw(harness.mongoose, 'AiJob', { orgId: u.organization.id, type: 'resume-parse', status: 'queued', createdBy: u.user.id, payload: { n: 1 }, ...fields });

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
  });
  afterAll(async () => { await harness.stop(); });

  it('jobs: create, scoped read, complete, release, markFailed (each a compare-and-set on the status)', async () => {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const created = await jobs().create({ orgId: u.organization.id, type: 'ats-score', createdBy: u.user.id, payload: { a: 1 } });
    expect(await coll('aijobs').findOne({ _id: created._id })).toMatchObject({ type: 'ats-score', status: 'queued', attempts: 0, payload: { a: 1 } });

    expect(String((await jobs().findByIdScoped(u.organization.id, created._id))._id)).toBe(String(created._id));
    expect(await jobs().findByIdScoped(other.organization.id, created._id)).toBeNull();

    // complete needs a processing row: a queued one is left alone
    expect(await jobs().complete(u.organization.id, created._id, { ok: true })).toBeNull();
    const claimed = await jobs().claim(u.organization.id, created._id, { leaseMs: 60000 });
    expect(claimed).toMatchObject({ status: 'processing', attempts: 1 });
    expect(await jobs().complete(other.organization.id, created._id, { ok: true })).toBeNull();
    const done = await jobs().complete(u.organization.id, created._id, { ok: true });
    expect(done).toMatchObject({ status: 'done', result: { ok: true }, error: null, lastError: null });
    expect(await jobs().complete(u.organization.id, created._id, { ok: false })).toBeNull(); // a second completion changes nothing
    expect(await jobs().markFailed(u.organization.id, created._id, 'late failure')).toBeNull(); // a late failure never overwrites a result
    expect(await coll('aijobs').findOne({ _id: created._id })).toMatchObject({ status: 'done', result: { ok: true } });

    const retry = await newJob(u, { status: 'processing', attempts: 1 });
    expect(await jobs().release(other.organization.id, retry._id, 'x')).toBeNull();
    const released = await jobs().release(u.organization.id, retry._id, 'transient');
    expect(released).toMatchObject({ status: 'queued', lastError: 'transient' });
    expect(await jobs().release(u.organization.id, retry._id, 'again')).toBeNull(); // not processing any more

    const failing = await newJob(u, { status: 'processing' });
    expect(await jobs().markFailed(other.organization.id, failing._id, 'x')).toBeNull();
    expect(await jobs().markFailed(u.organization.id, failing._id, 'boom')).toMatchObject({ status: 'failed_needs_review', error: 'boom' });
    expect(await jobs().markFailed(u.organization.id, failing._id, 'again')).toBeNull(); // already failed
    expect(await coll('aijobs').findOne({ _id: failing._id })).toMatchObject({ error: 'boom' });
    // a row that is still queued can be failed too (the guard names both statuses)
    const waiting = await newJob(u, { status: 'queued' });
    expect(await jobs().markFailed(u.organization.id, waiting._id, 'never ran')).toMatchObject({ status: 'failed_needs_review', error: 'never ran' });
  });

  it('jobs: the claim returns the updated row and a stale-queued scan sees only old queued rows, oldest first, within the limit', async () => {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const old = new Date(Date.now() - 3600_000);
    const older = new Date(Date.now() - 7200_000);
    const a = await newJob(u);
    const b = await newJob(u);
    const processing = await newJob(u, { status: 'processing' });
    await coll('aijobs').updateOne({ _id: a._id }, { $set: { updatedAt: old } });
    await coll('aijobs').updateOne({ _id: b._id }, { $set: { updatedAt: older } });
    await coll('aijobs').updateOne({ _id: processing._id }, { $set: { updatedAt: older } });
    const cutoff = new Date(Date.now() - 1800_000);
    const stale = await jobs().findStaleQueued(cutoff, 100);
    const mine = stale.filter((j) => String(j.orgId) === String(u.organization.id));
    expect(mine.map((j) => String(j._id))).toEqual([String(b._id), String(a._id)]); // queued only, oldest first
    expect((await jobs().findStaleQueued(cutoff, 1))).toHaveLength(1);
    expect(stale.every((j) => j.status === 'queued')).toBe(true);

    const c = await newJob(u);
    const claimed = await jobs().claim(u.organization.id, c._id, { leaseMs: 60000 });
    expect(claimed.status).toBe('processing'); // the document after the update, not before
    expect(claimed.attempts).toBe(1);
  });

  it('jobs: listFailed shows only this tenant\'s failed rows, oldest first, filtered by type and limited; requeueFailed replays one exactly once', async () => {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const f1 = await newJob(u, { status: 'failed_needs_review', error: 'e1', type: 'resume-parse', attempts: 3 });
    const f2 = await newJob(u, { status: 'failed_needs_review', error: 'e2', type: 'ats-score', attempts: 3 });
    await newJob(u, { status: 'done' });
    await newJob(other, { status: 'failed_needs_review', error: 'theirs' });
    await coll('aijobs').updateOne({ _id: f1._id }, { $set: { updatedAt: new Date(Date.now() - 5000) } });
    await coll('aijobs').updateOne({ _id: f2._id }, { $set: { updatedAt: new Date(Date.now() - 1000) } });

    const all = await jobs().listFailed(u.organization.id);
    expect(all.map((j) => String(j._id))).toEqual([String(f1._id), String(f2._id)]);
    expect((await jobs().listFailed(u.organization.id, { type: 'ats-score' })).map((j) => String(j._id))).toEqual([String(f2._id)]);
    expect(await jobs().listFailed(u.organization.id, { limit: 1 })).toHaveLength(1);
    expect(await jobs().listFailed(other.organization.id)).toHaveLength(1);

    expect(await jobs().requeueFailed(other.organization.id, f1._id)).toBeNull(); // not their job
    const requeued = await jobs().requeueFailed(u.organization.id, f1._id);
    expect(requeued).toMatchObject({ status: 'queued', attempts: 0, error: null });
    expect(await jobs().requeueFailed(u.organization.id, f1._id)).toBeNull(); // already replayed
    expect(await jobs().requeueFailed(u.organization.id, (await newJob(u, { status: 'done' }))._id)).toBeNull(); // only failed rows replay
  });

  it('agent runs: create, append a step, pause, finish, scoped read, and the claim returns the run as it was while paused', async () => {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const { id } = await runs().create(u.organization.id, { userId: u.user.id, agent: 'coach', budget: { maxSteps: 3 } });
    expect(typeof id).toBe('string');
    expect(await coll('agentruns').findOne({ _id: new harness.mongoose.Types.ObjectId(id) })).toMatchObject({ agent: 'coach', status: 'running', steps: [] });

    await runs().appendStep(other.organization.id, id, { kind: 'x' }, { steps: 9 }); // another tenant changes nothing
    expect((await runs().findByIdScoped(u.organization.id, id)).steps).toEqual([]);
    await runs().appendStep(u.organization.id, id, { kind: 'model', tokens: 5 }, { steps: 1, toolCalls: 0, tokensIn: 5, tokensOut: 2, activeMs: 10 });
    await runs().appendStep(u.organization.id, id, { kind: 'tool' }, { steps: 2, toolCalls: 1, tokensIn: 5, tokensOut: 2, activeMs: 20 });
    const stepped = await runs().findByIdScoped(u.organization.id, id);
    expect(stepped.steps).toEqual([{ kind: 'model', tokens: 5 }, { kind: 'tool' }]);
    expect(stepped.usage).toMatchObject({ steps: 2, toolCalls: 1, activeMs: 20 });
    expect(await runs().findByIdScoped(other.organization.id, id)).toBeNull();

    await runs().setAwaiting(u.organization.id, id, { pending: { tool: 'apply' }, usage: { steps: 2 } });
    expect(await runs().findByIdScoped(u.organization.id, id)).toMatchObject({ status: 'awaiting_approval', reason: 'approval_needed', pending: { tool: 'apply' } });
    const claimed = await runs().claimAwaiting(u.organization.id, u.user.id, id);
    expect(claimed.status).toBe('awaiting_approval'); // the paused run, as it was
    expect(await runs().findByIdScoped(u.organization.id, id)).toMatchObject({ status: 'running', reason: null });

    await runs().finish(other.organization.id, id, { status: 'failed' });
    expect((await runs().findByIdScoped(u.organization.id, id)).status).toBe('running');
    await runs().finish(u.organization.id, id, { status: 'completed', reason: 'answered', replyPreview: 'hi' });
    const finished = await runs().findByIdScoped(u.organization.id, id);
    expect(finished).toMatchObject({ status: 'completed', reason: 'answered', replyPreview: 'hi' });
    expect(finished.finishedAt).toBeInstanceOf(Date);
  });
});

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
    expect(await jobs().complete(u.organization.id, created._id, { ok: true }, 'any')).toBeNull();
    const claimed = await jobs().claim(u.organization.id, created._id, { leaseMs: 60000 });
    expect(claimed).toMatchObject({ status: 'processing', attempts: 1 });
    expect(await jobs().complete(other.organization.id, created._id, { ok: true }, claimed.claimToken)).toBeNull();
    const done = await jobs().complete(u.organization.id, created._id, { ok: true }, claimed.claimToken);
    expect(done).toMatchObject({ status: 'done', result: { ok: true }, error: null, lastError: null });
    expect(await jobs().complete(u.organization.id, created._id, { ok: false }, claimed.claimToken)).toBeNull(); // a second completion changes nothing
    expect(await jobs().markFailed(u.organization.id, created._id, 'late failure', claimed.claimToken)).toBeNull(); // a late failure never overwrites a result
    expect(await coll('aijobs').findOne({ _id: created._id })).toMatchObject({ status: 'done', result: { ok: true } });

    const retry = await newJob(u, { status: 'processing', attempts: 1, claimToken: 'tok-retry' });
    expect(await jobs().release(other.organization.id, retry._id, 'x', 'tok-retry')).toBeNull();
    const released = await jobs().release(u.organization.id, retry._id, 'transient', 'tok-retry');
    expect(released).toMatchObject({ status: 'queued', lastError: 'transient' });
    expect(await jobs().release(u.organization.id, retry._id, 'again', 'tok-retry')).toBeNull(); // not processing any more

    const failing = await newJob(u, { status: 'processing', claimToken: 'tok-fail' });
    expect(await jobs().markFailed(other.organization.id, failing._id, 'x', 'tok-fail')).toBeNull();
    expect(await jobs().markFailed(u.organization.id, failing._id, 'boom', 'tok-fail')).toMatchObject({ status: 'failed_needs_review', error: 'boom' });
    expect(await jobs().markFailed(u.organization.id, failing._id, 'again', 'tok-fail')).toBeNull(); // already failed
    expect(await coll('aijobs').findOne({ _id: failing._id })).toMatchObject({ error: 'boom' });
    // a row that is still queued can be failed too, without a token (it was never claimed); a processing row needs its claim's token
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

  // The sweeper after a worker died: findExpiredProcessing lists rows whose lease ran out (all tenants), reclaimExpired puts one back to queued.
  describe('jobs: expired leases (findExpiredProcessing, reclaimExpired)', () => {
    const ago = (ms) => new Date(Date.now() - ms);
    const setUpdated = (id, at) => coll('aijobs').updateOne({ _id: id }, { $set: { updatedAt: at } });

    it('lists an expired processing row, not a live lease, not a queued, done or failed row', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const expired = await newJob(u, { status: 'processing' });
      const live = await newJob(u, { status: 'processing' });
      const queued = await newJob(u, { status: 'queued' });
      const done = await newJob(u, { status: 'done' });
      const failed = await newJob(u, { status: 'failed' });
      for (const j of [expired, live, queued, done, failed]) await setUpdated(j._id, ago(20 * 60_000));
      await setUpdated(live._id, ago(1_000));
      const found = await jobs().findExpiredProcessing(ago(10 * 60_000));
      expect(found.map((j) => String(j._id))).toEqual([String(expired._id)]);
      // the cutoff is exclusive: a row last touched exactly at the cutoff is not yet expired
      const edge = ago(5 * 60_000);
      await setUpdated(live._id, edge);
      expect((await jobs().findExpiredProcessing(edge)).map((j) => String(j._id))).toEqual([String(expired._id)]);
      expect((await jobs().findExpiredProcessing(new Date(edge.getTime() + 1))).map((j) => String(j._id)).sort()).toEqual([String(expired._id), String(live._id)].sort());
    });

    it('lists rows of every organisation, oldest first, and stops at the limit', async () => {
      await harness.reset();
      const a = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const b = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const newest = await newJob(a, { status: 'processing' });
      const oldest = await newJob(b, { status: 'processing' });
      const middle = await newJob(a, { status: 'processing' });
      await setUpdated(newest._id, ago(30 * 60_000));
      await setUpdated(oldest._id, ago(90 * 60_000));
      await setUpdated(middle._id, ago(60 * 60_000));
      const all = await jobs().findExpiredProcessing(ago(10 * 60_000));
      expect(all.map((j) => String(j._id))).toEqual([String(oldest._id), String(middle._id), String(newest._id)]);
      expect((await jobs().findExpiredProcessing(ago(10 * 60_000), 2)).map((j) => String(j._id))).toEqual([String(oldest._id), String(middle._id)]);
      expect(await jobs().findExpiredProcessing(ago(10 * 60_000), 1)).toHaveLength(1);
      expect(await jobs().findExpiredProcessing(ago(100 * 60_000))).toEqual([]);
    });

    it('reclaims an expired row to queued with a reason, and leaves finished, live, queued and other-organisation rows alone', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const cutoff = ago(10 * 60_000);
      const expired = await newJob(u, { status: 'processing', attempts: 1, claimToken: 'tok-retry' });
      await setUpdated(expired._id, ago(20 * 60_000));

      // another tenant cannot reclaim it, and the row is unchanged
      expect(await jobs().reclaimExpired(other.organization.id, expired._id, cutoff)).toBeNull();
      expect(await coll('aijobs').findOne({ _id: expired._id })).toMatchObject({ status: 'processing' });

      const reclaimed = await jobs().reclaimExpired(u.organization.id, expired._id, cutoff);
      expect(reclaimed).toMatchObject({ status: 'queued', attempts: 1 });
      expect(reclaimed.lastError).toMatch(/lost.*lease ran out/);
      expect(await coll('aijobs').findOne({ _id: expired._id })).toMatchObject({ status: 'queued', lastError: reclaimed.lastError });

      for (const status of ['done', 'failed', 'queued']) {
        const row = await newJob(u, { status, result: status === 'done' ? { ok: true } : null });
        await setUpdated(row._id, ago(20 * 60_000));
        expect(await jobs().reclaimExpired(u.organization.id, row._id, cutoff)).toBeNull();
        expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status });
      }
      const live = await newJob(u, { status: 'processing' });
      await setUpdated(live._id, ago(1_000));
      expect(await jobs().reclaimExpired(u.organization.id, live._id, cutoff)).toBeNull();
      expect(await coll('aijobs').findOne({ _id: live._id })).toMatchObject({ status: 'processing' });
    });

    it('two sweepers racing for the same row: exactly one reclaims it', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const row = await newJob(u, { status: 'processing' });
      await setUpdated(row._id, ago(20 * 60_000));
      const cutoff = ago(10 * 60_000);
      const results = await Promise.all(Array.from({ length: 8 }, () => jobs().reclaimExpired(u.organization.id, row._id, cutoff)));
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'queued' });
    });

    // Audit round 2, m5: a claim token is a string. An operator object ({ $ne: 'x' }) used as the token matched any claim.
    it('an object, a number or an empty string is never a claim token', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const bad = [{ $ne: 'x' }, { $exists: true }, 7, true, '', [], ['tok-1']];
      for (const token of bad) {
        const row = await newJob(u, { status: 'processing', claimToken: 'tok-1' });
        expect(await jobs().heartbeat(u.organization.id, row._id, token), JSON.stringify(token)).toBeNull();
        expect(await jobs().complete(u.organization.id, row._id, { ok: 1 }, token), JSON.stringify(token)).toBeNull();
        expect(await jobs().release(u.organization.id, row._id, 'x', token), JSON.stringify(token)).toBeNull();
        expect(await jobs().markFailed(u.organization.id, row._id, 'x', token), JSON.stringify(token)).toBeNull();
        expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'processing', claimToken: 'tok-1' });
      }
      const row = await newJob(u, { status: 'processing', claimToken: 'tok-1' });
      expect(await jobs().complete(u.organization.id, row._id, { ok: 1 }, 'tok-1')).toMatchObject({ status: 'done' }); // the real token still works
    });

    // Audit round 1 (M1, M2): the heartbeat, the claim token, the reclaim counter and the stop at the limit, each on the stored row.
    it('heartbeat renews the lease of the claim that holds it and of no other', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const row = await newJob(u, { status: 'processing', claimToken: 'tok-1' });
      await setUpdated(row._id, ago(20 * 60_000));
      expect(await jobs().heartbeat(u.organization.id, row._id, undefined)).toBeNull();
      expect(await jobs().heartbeat(u.organization.id, row._id, 'tok-other')).toBeNull();
      expect(await jobs().heartbeat(other.organization.id, row._id, 'tok-1')).toBeNull();
      expect((await coll('aijobs').findOne({ _id: row._id })).updatedAt.getTime()).toBeLessThan(ago(10 * 60_000).getTime());
      const beat = await jobs().heartbeat(u.organization.id, row._id, 'tok-1');
      expect(beat).toMatchObject({ status: 'processing' });
      expect(beat.heartbeatAt).toBeInstanceOf(Date); // the updated row comes back, not the old one
      const stored = await coll('aijobs').findOne({ _id: row._id });
      expect(stored.heartbeatAt).toBeInstanceOf(Date);
      expect(stored.updatedAt.getTime()).toBeGreaterThan(ago(60_000).getTime());
      expect(await jobs().findExpiredProcessing(ago(10 * 60_000))).toEqual([]); // no longer expired
      await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'done' } });
      expect(await jobs().heartbeat(u.organization.id, row._id, 'tok-1')).toBeNull(); // a finished job is not renewed
    });

    it('reclaimExpired counts the reclaim, drops the token and stops at the limit; failExhausted takes over exactly there', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const cutoff = ago(10 * 60_000);
      const row = await newJob(u, { status: 'processing', claimToken: 'tok-1', reclaims: 1 });
      await setUpdated(row._id, ago(20 * 60_000));
      const first = await jobs().reclaimExpired(u.organization.id, row._id, cutoff, { maxReclaims: 3 });
      expect(first).toMatchObject({ status: 'queued', reclaims: 2, claimToken: null });
      // not exhausted yet: failExhausted does nothing to a row below the limit
      await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'processing', claimToken: 'tok-2', updatedAt: ago(20 * 60_000) } });
      expect(await jobs().failExhausted(u.organization.id, row._id, cutoff, 3)).toBeNull();
      expect(await jobs().reclaimExpired(u.organization.id, row._id, cutoff, { maxReclaims: 3 })).toMatchObject({ reclaims: 3 });
      // at the limit: reclaim refuses, failExhausted stops the job with a message that names the limit
      await coll('aijobs').updateOne({ _id: row._id }, { $set: { status: 'processing', claimToken: 'tok-3', updatedAt: ago(20 * 60_000) } });
      expect(await jobs().reclaimExpired(u.organization.id, row._id, cutoff, { maxReclaims: 3 })).toBeNull();
      expect(await jobs().failExhausted(other.organization.id, row._id, cutoff, 3)).toBeNull();
      const live = await newJob(u, { status: 'processing', reclaims: 3 });
      await setUpdated(live._id, ago(1_000));
      expect(await jobs().failExhausted(u.organization.id, live._id, cutoff, 3)).toBeNull(); // a live lease is left alone
      const stopped = await jobs().failExhausted(u.organization.id, row._id, cutoff, 3);
      expect(stopped).toMatchObject({ status: 'failed_needs_review', claimToken: null });
      expect(stopped.error).toMatch(/lost 4 times.*since the job was created or last replayed.*needs review/); // 3 reclaims, then the 4th loss stops it (audit round 2, m2)
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'failed_needs_review' });
      expect(await jobs().failExhausted(u.organization.id, row._id, cutoff, 3)).toBeNull(); // once
    });

    it('claim takes over an expired processing row under a new token, counts attempt and reclaim, and refuses at the limit', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const row = await newJob(u, { status: 'processing', claimToken: 'old', attempts: 1, reclaims: 0 });
      await setUpdated(row._id, ago(20 * 60_000));
      const live = await newJob(u, { status: 'processing', claimToken: 'live' });
      await setUpdated(live._id, ago(1_000));
      expect(await jobs().claim(u.organization.id, live._id, { leaseMs: 60_000, maxReclaims: 3 })).toBeNull(); // a live lease is not taken
      const taken = await jobs().claim(u.organization.id, row._id, { leaseMs: 60_000, maxReclaims: 3 });
      expect(taken).toMatchObject({ status: 'processing', attempts: 2, reclaims: 1 });
      expect(taken.claimToken).toBeTruthy();
      expect(taken.claimToken).not.toBe('old');
      const worn = await newJob(u, { status: 'processing', claimToken: 'w', reclaims: 3 });
      await setUpdated(worn._id, ago(20 * 60_000));
      expect(await jobs().claim(u.organization.id, worn._id, { leaseMs: 60_000, maxReclaims: 3 })).toBeNull();
    });

    it('findStaleQueued sees old queued rows only, oldest first by update time (not by insertion), within the limit', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const old = await newJob(u, { status: 'queued' }); // inserted first, but not the oldest
      const older = await newJob(u, { status: 'queued' }); // inserted second, the oldest
      const fresh = await newJob(u, { status: 'queued' });
      const busy = await newJob(u, { status: 'processing' });
      await setUpdated(older._id, ago(90 * 60_000));
      await setUpdated(old._id, ago(60 * 60_000));
      await setUpdated(busy._id, ago(90 * 60_000));
      await setUpdated(fresh._id, ago(1_000));
      expect((await jobs().findStaleQueued(ago(10 * 60_000))).map((j) => String(j._id))).toEqual([String(older._id), String(old._id)]);
      expect((await jobs().findStaleQueued(ago(10 * 60_000), 1)).map((j) => String(j._id))).toEqual([String(older._id)]);
      expect((await jobs().findStaleQueued(ago(10 * 60_000)))[0]).not.toHaveProperty('save'); // plain objects (lean)
    });

    it('findExpiredProcessing orders by update time, not by insertion, and returns plain objects', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const second = await newJob(u, { status: 'processing' });
      const first = await newJob(u, { status: 'processing' });
      await setUpdated(second._id, ago(30 * 60_000));
      await setUpdated(first._id, ago(60 * 60_000));
      const found = await jobs().findExpiredProcessing(ago(10 * 60_000));
      expect(found.map((j) => String(j._id))).toEqual([String(first._id), String(second._id)]);
      expect(found[0]).not.toHaveProperty('save');
    });

    it('complete and release without a token change nothing, even on a processing row', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const row = await newJob(u, { status: 'processing', claimToken: 'tok-1' });
      for (const token of [undefined, null, '']) {
        expect(await jobs().complete(u.organization.id, row._id, { ok: true }, token)).toBeNull();
        expect(await jobs().release(u.organization.id, row._id, 'x', token)).toBeNull();
      }
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'processing', claimToken: 'tok-1' });
    });

    it('with no token, heartbeat, complete and release touch no row, not even one whose own token is empty', async () => {
      await harness.reset();
      const u = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
      const row = await newJob(u, { status: 'processing', claimToken: null });
      for (const token of [undefined, null, '']) {
        expect(await jobs().heartbeat(u.organization.id, row._id, token)).toBeNull();
        expect(await jobs().complete(u.organization.id, row._id, { ok: true }, token)).toBeNull();
        expect(await jobs().release(u.organization.id, row._id, 'x', token)).toBeNull();
      }
      expect(await coll('aijobs').findOne({ _id: row._id })).toMatchObject({ status: 'processing', claimToken: null });
    });
  });
});

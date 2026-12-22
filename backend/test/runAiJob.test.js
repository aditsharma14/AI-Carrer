import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { UnrecoverableError } = require('bullmq');
const aiJobRepository = require('../src/modules/aiJobs/aiJob.repository');
const { runAiJob } = require('../src/queue/runAiJob');
const { payloadVersionProblem, withVersion, PAYLOAD_VERSION } = require('../src/queue/payload');

afterEach(() => vi.restoreAllMocks());

// The repository is stubbed here, so these test runAiJob's own decisions: which
// transition it asks for, and when. The compare-and-set itself (the update filter) is
// tested against a real database in test/integration/jobLifecycle.test.js.
const data = { aiJobId: 'aj1', orgId: 'org1', v: 1 };
const attemptJob = (attemptsMade, attempts = 3, overrides = {}) => ({ data, attemptsMade, opts: { attempts }, ...overrides });

// `values` overrides what a stubbed repository method resolves to.
function repo(values = {}) {
  const stub = (name, fallback) => vi.spyOn(aiJobRepository, name).mockResolvedValue(name in values ? values[name] : fallback);
  return {
    claim: stub('claim', { _id: 'aj1', claimToken: 'tok1' }),
    complete: stub('complete', { _id: 'aj1' }),
    release: stub('release', { _id: 'aj1' }),
    markFailed: stub('markFailed', { _id: 'aj1' }),
    find: stub('findByIdScoped', null),
  };
}

describe('runAiJob: success', () => {
  it('claims, runs the handler with the job data, and records its result', async () => {
    const r = repo();
    const handler = vi.fn().mockResolvedValue({ ok: 1 });

    await runAiJob('q', handler)(attemptJob(0));

    expect(r.claim).toHaveBeenCalledWith('org1', 'aj1', { leaseMs: expect.any(Number), maxReclaims: expect.any(Number) });
    expect(handler).toHaveBeenCalledWith(data, expect.objectContaining({ aiJobId: 'aj1', orgId: 'org1' }));
    expect(r.complete).toHaveBeenCalledWith('org1', 'aj1', { ok: 1 }, 'tok1'); // the token of THIS claim
    expect(r.markFailed).not.toHaveBeenCalled();
  });

  it('runs onDone after the result is recorded, and swallows its failure', async () => {
    const r = repo();
    const onDone = vi.fn().mockRejectedValue(new Error('notification down'));

    await expect(runAiJob('q', async () => ({ ok: 1 }), { onDone })(attemptJob(0))).resolves.toBeUndefined();

    expect(onDone).toHaveBeenCalledWith(data, { ok: 1 });
    expect(r.complete).toHaveBeenCalled();
    expect(r.release).not.toHaveBeenCalled();
    expect(r.markFailed).not.toHaveBeenCalled();
  });

  it('does not run onDone when the result could not be recorded (the state had moved on)', async () => {
    repo({ complete: null });
    const onDone = vi.fn();
    await runAiJob('q', async () => ({}), { onDone })(attemptJob(0));
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('runAiJob: duplicate and concurrent deliveries', () => {
  it.each(['done', 'failed_needs_review'])('a job already %s is acknowledged and nothing is redone', async (status) => {
    const r = repo({ claim: null, findByIdScoped: { status } });
    const handler = vi.fn();

    await expect(runAiJob('q', handler)(attemptJob(0))).resolves.toBeUndefined();

    expect(handler).not.toHaveBeenCalled();
    expect(r.complete).not.toHaveBeenCalled();
    expect(r.markFailed).not.toHaveBeenCalled();
  });

  it('a job another delivery is working on is not touched; this delivery throws so BullMQ retries it', async () => {
    const r = repo({ claim: null, findByIdScoped: { status: 'processing' } });
    const handler = vi.fn();

    await expect(runAiJob('q', handler)(attemptJob(2))).rejects.toThrow(/another delivery/); // even on the final attempt
    expect(handler).not.toHaveBeenCalled();
    expect(r.markFailed).not.toHaveBeenCalled();
    expect(r.release).not.toHaveBeenCalled();
  });

  it('a job whose AiJob row is gone is skipped', async () => {
    repo({ claim: null });
    const handler = vi.fn();
    await expect(runAiJob('q', handler)(attemptJob(0))).resolves.toBeUndefined();
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('runAiJob: failure is recorded only on the final attempt', () => {
  it.each([0, 1])('attempt %i of 3 failing puts the job back to queued and rethrows, never failed', async (attemptsMade) => {
    const r = repo();
    const onFinalFailure = vi.fn();

    await expect(runAiJob('q', async () => { throw new Error('llm down'); }, { onFinalFailure })(attemptJob(attemptsMade))).rejects.toThrow('llm down');

    expect(r.release).toHaveBeenCalledWith('org1', 'aj1', 'llm down', 'tok1');
    expect(r.markFailed).not.toHaveBeenCalled();
    expect(onFinalFailure).not.toHaveBeenCalled();
  });

  it('the final attempt (attemptsMade + 1 >= attempts) marks it failed, runs onFinalFailure, and rethrows', async () => {
    const r = repo();
    const onFinalFailure = vi.fn();
    const boom = new Error('llm down');

    await expect(runAiJob('q', async () => { throw boom; }, { onFinalFailure })(attemptJob(2))).rejects.toBe(boom);

    expect(r.markFailed).toHaveBeenCalledWith('org1', 'aj1', 'llm down', 'tok1');
    expect(r.release).not.toHaveBeenCalled();
    expect(onFinalFailure).toHaveBeenCalledWith(data, boom);
  });

  it('an UnrecoverableError is final even on the first attempt', async () => {
    const r = repo();
    await expect(runAiJob('q', async () => { throw new UnrecoverableError('bad input'); })(attemptJob(0))).rejects.toThrow('bad input');
    expect(r.markFailed).toHaveBeenCalled();
  });

  it('a bare job with no queue options counts as one attempt, so it fails at once', async () => {
    const r = repo();
    await expect(runAiJob('q', async () => { throw new Error('x'); })({ data })).rejects.toThrow('x');
    expect(r.markFailed).toHaveBeenCalled();
  });

  it('a bookkeeping failure does not hide the real error', async () => {
    repo();
    vi.spyOn(aiJobRepository, 'release').mockRejectedValue(new Error('mongo down'));
    await expect(runAiJob('q', async () => { throw new Error('the real one'); })(attemptJob(0))).rejects.toThrow('the real one');
  });
});

describe('runAiJob: payload version', () => {
  it('an unknown version is marked failed with a clear message, not retried, and the handler never runs', async () => {
    const r = repo();
    const handler = vi.fn();

    await expect(runAiJob('q', handler)({ data: { ...data, v: 99 }, attemptsMade: 0, opts: { attempts: 3 } })).resolves.toBeUndefined();

    expect(handler).not.toHaveBeenCalled();
    expect(r.claim).not.toHaveBeenCalled();
    expect(r.markFailed).toHaveBeenCalledWith('org1', 'aj1', expect.stringMatching(/Unsupported job payload version 99/));
  });

  it('a payload with no version (queued before versioning) is treated as version 1', async () => {
    const r = repo();
    const handler = vi.fn().mockResolvedValue({});
    await runAiJob('q', handler)({ data: { aiJobId: 'aj1', orgId: 'org1' }, attemptsMade: 0, opts: { attempts: 3 } });
    expect(handler).toHaveBeenCalled();
    expect(r.markFailed).not.toHaveBeenCalled();
  });
});

describe('payload helpers', () => {
  it('stamps the current version and recognises it', () => {
    expect(withVersion({ a: 1 })).toEqual({ a: 1, v: PAYLOAD_VERSION });
    expect(payloadVersionProblem({ v: PAYLOAD_VERSION })).toBeNull();
    expect(payloadVersionProblem({})).toBeNull();
    expect(payloadVersionProblem({ v: 'x' })).toMatch(/Unsupported/);
    expect(payloadVersionProblem({ v: 0 })).toMatch(/Unsupported/);
  });
});

describe('runAiJob: the lease heartbeat', () => {
  const environment = require('../src/config/env');
  const saved = { ...environment.queue };
  afterEach(() => { Object.assign(environment.queue, saved); vi.useRealTimers(); });

  it('renews the lease with the claim token while the handler runs, and stops when it ends', async () => {
    vi.useFakeTimers();
    environment.queue.heartbeatMs = 1000;
    const r = repo();
    const beat = vi.spyOn(aiJobRepository, 'heartbeat').mockResolvedValue({ _id: 'aj1' });
    const running = runAiJob('q', () => new Promise((resolve) => setTimeout(() => resolve({ ok: 1 }), 3500)))(attemptJob(0));
    await vi.advanceTimersByTimeAsync(3600);
    await running;
    expect(beat).toHaveBeenCalledTimes(3);
    expect(beat).toHaveBeenCalledWith('org1', 'aj1', 'tok1');
    await vi.advanceTimersByTimeAsync(5000);
    expect(beat).toHaveBeenCalledTimes(3); // none after the job ended
    expect(r.complete).toHaveBeenCalledWith('org1', 'aj1', { ok: 1 }, 'tok1');
  });

  it('stops renewing once a renewal finds the claim gone, and keeps going after a renewal that only failed', async () => {
    vi.useFakeTimers();
    environment.queue.heartbeatMs = 1000;
    repo();
    const beat = vi.spyOn(aiJobRepository, 'heartbeat').mockRejectedValueOnce(new Error('mongo blip')).mockResolvedValueOnce({ _id: 'aj1' }).mockResolvedValue(null);
    const running = runAiJob('q', () => new Promise((resolve) => setTimeout(() => resolve({}), 8000)))(attemptJob(0));
    await vi.advanceTimersByTimeAsync(8100);
    await running;
    expect(beat).toHaveBeenCalledTimes(3); // blip, ok, then "gone": no fourth
  });

  it('a heartbeat for the final failure is also stopped, and the failure carries the claim token', async () => {
    vi.useFakeTimers();
    environment.queue.heartbeatMs = 1000;
    const r = repo();
    const beat = vi.spyOn(aiJobRepository, 'heartbeat').mockResolvedValue({ _id: 'aj1' });
    const running = runAiJob('q', () => new Promise((_, reject) => setTimeout(() => reject(new Error('late')), 1500)))(attemptJob(2));
    const settled = running.catch((e) => e);
    await vi.advanceTimersByTimeAsync(1600);
    expect((await settled).message).toBe('late');
    await vi.advanceTimersByTimeAsync(5000);
    expect(beat).toHaveBeenCalledTimes(1);
    expect(r.markFailed).toHaveBeenCalledWith('org1', 'aj1', 'late', 'tok1');
  });
});

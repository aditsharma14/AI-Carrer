import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

// Task 9 (continued): a worker that crashes and is retried, and an approval delivered twice. The compare-and-set itself is
// proved against a real database in test/integration/concurrency.test.js; here the repository is a small in-memory state
// machine with the same transitions, so the sequence of deliveries is asserted end to end through the real runAiJob / decide.
const require = createRequire(import.meta.url);
const aiJobRepository = require('../src/modules/aiJobs/aiJob.repository');
const { runAiJob } = require('../src/queue/runAiJob');
const agentRunRepository = require('../src/modules/agentRuns/agentRun.repository');
const agentRunService = require('../src/modules/agentRuns/agentRun.service');
const auditService = require('../src/modules/audit/audit.service');

afterEach(() => vi.restoreAllMocks());

function jobState(initial = 'queued') {
  const job = { status: initial, attempts: 0, result: null, lastError: null };
  vi.spyOn(aiJobRepository, 'claim').mockImplementation(async () => (job.status === 'queued' ? ((job.status = 'processing'), (job.attempts += 1), { _id: 'j1' }) : null));
  vi.spyOn(aiJobRepository, 'complete').mockImplementation(async (o, id, result) => (job.status === 'processing' ? ((job.status = 'done'), (job.result = result), { _id: id }) : null));
  vi.spyOn(aiJobRepository, 'release').mockImplementation(async (o, id, msg) => (job.status === 'processing' ? ((job.status = 'queued'), (job.lastError = msg), { _id: id }) : null));
  vi.spyOn(aiJobRepository, 'markFailed').mockImplementation(async (o, id, msg) => ((job.status = 'failed'), (job.lastError = msg), { _id: id }));
  vi.spyOn(aiJobRepository, 'findByIdScoped').mockResolvedValue(null);
  return job;
}
const delivery = (attemptsMade) => ({ data: { aiJobId: 'j1', orgId: 'o1', v: 1 }, attemptsMade, opts: { attempts: 3 } });

describe('worker crash and retry', () => {
  it('a delivery that fails is released; the redelivery runs it again and finishes it exactly once', async () => {
    const job = jobState();
    let runs = 0;
    const work = runAiJob('q', async () => { runs += 1; if (runs === 1) throw new Error('worker crashed'); return { ok: true }; });
    await expect(work(delivery(0))).rejects.toThrow('worker crashed');
    expect(job).toMatchObject({ status: 'queued', lastError: 'worker crashed', attempts: 1 });
    await work(delivery(1));
    expect(job).toMatchObject({ status: 'done', result: { ok: true }, attempts: 2 });
    expect(runs).toBe(2);
  });

  it('a duplicate delivery of a finished job does no work', async () => {
    const job = jobState();
    let runs = 0;
    const work = runAiJob('q', async () => { runs += 1; return { ok: true }; });
    await work(delivery(0));
    await work(delivery(0)); // not claimable and the row is not in progress: skipped quietly, the handler does not run again
    expect(runs).toBe(1);
    expect(job.status).toBe('done');
  });

  it('failing on every attempt ends failed after the last one, not queued forever', async () => {
    const job = jobState();
    const work = runAiJob('q', async () => { throw new Error('always'); });
    for (const made of [0, 1, 2]) {
      await expect(work(delivery(made))).rejects.toThrow('always');
      if (made < 2) expect(job.status).toBe('queued');
    }
    expect(job).toMatchObject({ status: 'failed', lastError: 'always' });
  });
});

describe('duplicate approval', () => {
  it('the second decision on the same run is a 409 and only one decision goes on to resume it', async () => {
    let waiting = true;
    const run = { _id: 'r1', agent: 'careerCoach', userId: 'u1', pending: { tool: 'saveGoal' }, input: {} };
    vi.spyOn(agentRunRepository, 'claimAwaiting').mockImplementation(async () => (waiting ? ((waiting = false), run) : null));
    vi.spyOn(agentRunRepository, 'findByIdScoped').mockResolvedValue({ ...run });
    const audit = vi.spyOn(auditService, 'record').mockResolvedValue();
    // The winner proceeds to resumeRun with a fake run, which may itself reject; what matters is who got past the claim.
    const settled = await Promise.allSettled([agentRunService.decide('o1', 'u1', 'r1', 'approve'), agentRunService.decide('o1', 'u1', 'r1', 'approve')]);
    expect(settled.filter((x) => x.status === 'rejected' && x.reason?.statusCode === 409)).toHaveLength(1);
    expect(audit).toHaveBeenCalledTimes(1); // one audit record = one decision went past the claim
  });

  it('another user deciding on the run is told it does not exist, never that it is waiting', async () => {
    vi.spyOn(agentRunRepository, 'claimAwaiting').mockResolvedValue(null);
    vi.spyOn(agentRunRepository, 'findByIdScoped').mockResolvedValue({ _id: 'r1', userId: 'owner' });
    await expect(agentRunService.decide('o1', 'intruder', 'r1', 'approve')).rejects.toMatchObject({ statusCode: 404 });
  });
});

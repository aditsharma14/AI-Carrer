import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { UnrecoverableError } = require('bullmq');
const { createReplay } = require('../src/queue/replay');
const { RETRY_BUDGETS, MAX_ATTEMPTS, attemptsFor } = require('../src/queue/retryBudgets');
const aiJobRepository = require('../src/modules/aiJobs/aiJob.repository');
const { runAiJob } = require('../src/queue/runAiJob');
const fs = require('node:fs');
const path = require('node:path');

afterEach(() => vi.restoreAllMocks());

function rig({ rows, failAdd = false } = {}) {
  const state = new Map(rows.map((r) => [String(r._id), { ...r, status: 'failed_needs_review' }]));
  const removed = [];
  const added = [];
  const repository = {
    listFailed: async (org, { type, limit }) => [...state.values()].filter((r) => r.orgId === org && r.status === 'failed_needs_review' && (!type || r.type === type)).slice(0, limit),
    requeueFailed: async (org, id) => { const r = state.get(String(id)); if (!r || r.orgId !== org || r.status !== 'failed_needs_review') return null; r.status = 'queued'; return r; },
  };
  const queues = { qa: { getJob: async (id) => (id === 'bull-a1' ? { remove: async () => removed.push(id) } : null) } };
  const replay = createReplay({
    repository, queues, routes: { typeA: { queueName: 'qa', jobName: 'jobA' } },
    bullJobId: (id) => `bull-${id}`,
    addBounded: async (q, name, data, opts) => { if (failAdd) throw new Error('queue unavailable'); added.push({ q, name, data, opts }); },
    markFailed: async (org, id, msg) => { const r = state.get(String(id)); r.status = 'failed_needs_review'; r.error = msg; },
    logger: { error() {} },
  });
  return { replay, state, removed, added };
}
const rows = [
  { _id: 'a1', orgId: 'o1', type: 'typeA', payload: { x: 1 } },
  { _id: 'a2', orgId: 'o1', type: 'typeA', payload: { x: 2 } },
  { _id: 'b1', orgId: 'o2', type: 'typeA', payload: { x: 3 } },
];

describe('replay of dead-lettered jobs', () => {
  it('is a dry run by default: lists, changes nothing', async () => {
    const r = rig({ rows });
    const s = await r.replay({ orgId: 'o1' });
    expect(s).toMatchObject({ found: 2, dryRun: true, replayed: 0, ids: ['a1', 'a2'] });
    expect(r.added).toEqual([]);
    expect([...r.state.values()].every((x) => x.status === 'failed_needs_review')).toBe(true);
  });
  it('with apply: re-queues one organization only, removes the stale queue job, re-adds with the stored payload and the same job id', async () => {
    const r = rig({ rows });
    const s = await r.replay({ orgId: 'o1', apply: true });
    expect(s).toMatchObject({ replayed: 2, skipped: 0, failed: 0 });
    expect(r.removed).toEqual(['bull-a1']);
    expect(r.added[0]).toMatchObject({ q: 'qa', name: 'jobA', data: { aiJobId: 'a1', orgId: 'o1', x: 1 }, opts: { jobId: 'bull-a1' } });
    expect(r.state.get('b1').status).toBe('failed_needs_review'); // another tenant untouched
  });
  it('a second replay finds nothing: no double replay', async () => {
    const r = rig({ rows });
    await r.replay({ orgId: 'o1', apply: true });
    expect((await r.replay({ orgId: 'o1', apply: true })).found).toBe(0);
  });
  it('a row someone else replayed between the listing and the compare-and-set is skipped, not added twice', async () => {
    const added = [];
    const replay = createReplay({
      repository: { listFailed: async () => [{ _id: 'a1', orgId: 'o1', type: 'typeA', payload: {} }], requeueFailed: async () => null },
      queues: { qa: { getJob: async () => null } }, routes: { typeA: { queueName: 'qa', jobName: 'j' } },
      bullJobId: (id) => id, addBounded: async (...a) => added.push(a), markFailed: async () => {}, logger: { error() {} },
    });
    expect(await replay({ orgId: 'o1', apply: true })).toMatchObject({ replayed: 0, skipped: 1 });
    expect(added).toEqual([]);
  });
  it('when the queue is down the row goes back to failed with the reason, and the count says so', async () => {
    const r = rig({ rows, failAdd: true });
    const s = await r.replay({ orgId: 'o1', apply: true });
    expect(s).toMatchObject({ replayed: 0, failed: 2 });
    expect(r.state.get('a1')).toMatchObject({ status: 'failed_needs_review', error: 'replay failed: queue unavailable' });
  });
  it('caps the batch and needs an organization', async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ _id: `m${i}`, orgId: 'o1', type: 'typeA', payload: {} }));
    expect((await rig({ rows: many }).replay({ orgId: 'o1', limit: 9999 })).found).toBe(200);
    await expect(rig({ rows }).replay({})).rejects.toThrow(/orgId/);
  });
  it('the repository functions take the tenant first and move only failed rows', () => {
    expect(aiJobRepository.listFailed.length).toBeGreaterThanOrEqual(1);
    const text = fs.readFileSync(path.resolve(__dirname, '../src/modules/aiJobs/aiJob.repository.js'), 'utf8');
    expect(text).toMatch(/requeueFailed\(orgId, jobId\)[\s\S]*status: 'failed_needs_review' \}/);
  });
});

describe('retry budgets', () => {
  it('every queue has an explicit budget between 1 and the maximum', () => {
    const { QUEUE_NAMES } = (() => {
      const text = fs.readFileSync(path.resolve(__dirname, '../src/queue/queues.js'), 'utf8');
      const names = [...text.slice(text.indexOf('QUEUE_NAMES = {'), text.indexOf('};', text.indexOf('QUEUE_NAMES = {'))).matchAll(/:\s*'([a-z-]+)'/g)].map((m) => m[1]);
      return { QUEUE_NAMES: names };
    })();
    expect(QUEUE_NAMES.length).toBeGreaterThanOrEqual(10);
    for (const name of QUEUE_NAMES) {
      expect(RETRY_BUDGETS[name], `no explicit budget for ${name}`).toBeGreaterThanOrEqual(1);
      expect(attemptsFor(name)).toBeLessThanOrEqual(MAX_ATTEMPTS);
    }
    expect(Object.keys(RETRY_BUDGETS).sort()).toEqual([...QUEUE_NAMES].sort());
  });
});

describe('a poisoned job does not block the ones behind it', () => {
  // The handler-level guarantee (the BullMQ worker runs jobs independently; a real-Redis version of this belongs to the CI integration run).
  it('an unsupported payload is failed once, never retried, and the next job still completes', async () => {
    const repo = {
      claim: vi.spyOn(aiJobRepository, 'claim').mockResolvedValue({ _id: 'x', claimToken: 'tk' }),
      complete: vi.spyOn(aiJobRepository, 'complete').mockResolvedValue({ _id: 'x' }),
      markFailed: vi.spyOn(aiJobRepository, 'markFailed').mockResolvedValue({ _id: 'x' }),
    };
    const handler = vi.fn(async (data) => { if (data.poison) throw new UnrecoverableError('cannot be understood'); return { ok: data.aiJobId }; });
    const run = runAiJob('q', handler);
    const poison = { data: { aiJobId: 'p', orgId: 'o1', v: 1, poison: true }, attemptsMade: 0, opts: { attempts: 3 } };
    await expect(run(poison)).rejects.toThrow(UnrecoverableError);
    expect(repo.markFailed).toHaveBeenCalledTimes(1); // final on the first attempt: no retry loop
    await run({ data: { aiJobId: 'good', orgId: 'o1', v: 1 }, attemptsMade: 0, opts: { attempts: 3 } });
    expect(repo.complete).toHaveBeenCalledWith('o1', 'good', { ok: 'good' }, 'tk');
  });
});

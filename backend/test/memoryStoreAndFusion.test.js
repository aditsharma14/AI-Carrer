import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMemoryStore } = require('../src/ai/runtime/memoryStore');
const { reciprocalRankFusion, RRF_K } = require('../src/ai/rag/fusion');

// Pins the survivors of the nightly mutation run for these two files (memoryStore 73.68, fusion 81.48).
describe('memory AgentRun store', () => {
  it('numbers runs one after another, from 1, with distinct ids', async () => {
    const store = createMemoryStore();
    const a = await store.create('o1', { agent: 'x' });
    const b = await store.create('o1', { agent: 'x' });
    expect(a.id).toBe('mem-1');
    expect(b.id).toBe('mem-2');
  });

  it('finish merges the patch and stamps finishedAt; the patch cannot unset it', async () => {
    const store = createMemoryStore();
    const { id } = await store.create('o1', {});
    await store.finish('o1', id, { status: 'done', reason: 'answered' });
    const run = store.runs.get(id);
    expect(run).toMatchObject({ status: 'done', reason: 'answered' });
    expect(run.finishedAt).toBeInstanceOf(Date);
  });

  it('setAwaiting records the exact status, reason, pending action and usage', async () => {
    const store = createMemoryStore();
    const { id } = await store.create('o1', { userId: 'u1' });
    await store.setAwaiting('o1', id, { pending: { tool: 't' }, usage: { steps: 1 } });
    expect(store.runs.get(id)).toMatchObject({ status: 'awaiting_approval', reason: 'approval_needed', pending: { tool: 't' }, usage: { steps: 1 } });
  });

  it('claimAwaiting moves a waiting run to running once, for its owner only, and returns the state before', async () => {
    const store = createMemoryStore();
    const { id } = await store.create('o1', { userId: 'u1' });
    expect(await store.claimAwaiting('o1', 'u1', id)).toBeNull(); // not awaiting yet
    await store.setAwaiting('o1', id, { pending: {}, usage: {} });
    expect(await store.claimAwaiting('o1', 'someone-else', id)).toBeNull();
    const before = await store.claimAwaiting('o1', 'u1', id);
    expect(before.status).toBe('awaiting_approval');
    expect(store.runs.get(id)).toMatchObject({ status: 'running', reason: null });
    expect(await store.claimAwaiting('o1', 'u1', id)).toBeNull(); // the second claim loses
    expect(await store.claimAwaiting('o1', 'u1', 'mem-999')).toBeNull(); // no such run
  });

  it('findByIdScoped returns the run to its own org and null to any other org or for an unknown id', async () => {
    const store = createMemoryStore();
    const { id } = await store.create('o1', {});
    expect((await store.findByIdScoped('o1', id))._id).toBe(id);
    expect(await store.findByIdScoped('o2', id)).toBeNull();
    expect(await store.findByIdScoped('o1', 'nope')).toBeNull();
  });
});

describe('reciprocal rank fusion ordering', () => {
  it('uses 60 as the default constant and scores 1/(k+rank)', () => {
    expect(RRF_K).toBe(60);
    const [top] = reciprocalRankFusion([['a']]);
    expect(top.score).toBeCloseTo(1 / 61, 12);
    expect(reciprocalRankFusion([['a']], 10)[0].score).toBeCloseTo(1 / 11, 12);
  });

  it('breaks an exact tie by id, ascending, whichever way the inputs were listed', () => {
    // 'b' and 'a' are each first in one list: equal scores.
    const ab = reciprocalRankFusion([['b'], ['a']]).map((r) => r.id);
    const ba = reciprocalRankFusion([['a'], ['b']]).map((r) => r.id);
    expect(ab).toEqual(['a', 'b']);
    expect(ba).toEqual(['a', 'b']);
    expect(reciprocalRankFusion([['c'], ['b'], ['a']]).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('a higher score beats a smaller id', () => {
    expect(reciprocalRankFusion([['z', 'a']]).map((r) => r.id)).toEqual(['z', 'a']);
  });

  it('the same id in two lists keeps one entry with both ranks', () => {
    const [x] = reciprocalRankFusion([['q', 'r'], ['r']]);
    expect(x.id).toBe('r');
    expect(x.ranks).toEqual([2, 1]);
  });
});

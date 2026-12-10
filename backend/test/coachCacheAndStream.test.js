import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

const require = createRequire(import.meta.url);
const repo = require('../src/modules/coaching/coaching.repository');
const agent = require('../src/ai/agents/careerCoachAgent');
const service = require('../src/modules/coaching/coaching.service');
const controller = require('../src/modules/coaching/coaching.controller');
const { registry } = require('../src/lib/metrics');

const session = (userId, messages = []) => ({ _id: 's1', userId, messages });
let converse;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(repo, 'findSessionScoped').mockImplementation(async () => session('u1'));
  vi.spyOn(repo, 'appendMessage').mockImplementation(async () => ({ _id: 's1' }));
  converse = vi.spyOn(agent, 'converseDetailed').mockResolvedValue({ status: 'completed', reply: 'Learn Docker first.', degraded: false });
});

describe('coach semantic cache (wired into sendMessage)', () => {
  it('a repeated first question hits: the agent is called once and the hit is counted', async () => {
    const q = `How do I get better at backend work? ${Math.random()}`;
    const first = await service.sendMessage('orgA', 'u1', 's1', q);
    const second = await service.sendMessage('orgA', 'u1', 's1', q);
    expect(first.cached).toBeUndefined();
    expect(second).toMatchObject({ message: 'Learn Docker first.', cached: true });
    expect(converse).toHaveBeenCalledTimes(1);
    const metric = await registry.getSingleMetricAsString('ai_semantic_cache_total');
    expect(metric).toMatch(/feature="coach",result="hit"} [1-9]/);
    expect(service.cacheStats().hitRate).toBeGreaterThan(0);
  });

  it('never crosses tenants', async () => {
    const q = `Same question for two tenants ${Math.random()}`;
    await service.sendMessage('orgA', 'u1', 's1', q);
    const other = await service.sendMessage('orgB', 'u1', 's1', q);
    expect(other.cached).toBeUndefined();
    expect(converse).toHaveBeenCalledTimes(2);
  });

  it('does not cache a paused run or a turn with history', async () => {
    converse.mockResolvedValue({ status: 'awaiting_approval', reply: null, pending: { tool: 'saveGoal', description: 'Save goal' }, runId: 'r1' });
    const q = `Save my goal ${Math.random()}`;
    await service.sendMessage('orgA', 'u1', 's1', q);
    await service.sendMessage('orgA', 'u1', 's1', q);
    expect(converse).toHaveBeenCalledTimes(2);
    converse.mockResolvedValue({ status: 'completed', reply: 'x', degraded: false });
    repo.findSessionScoped.mockImplementation(async () => session('u1', [{ role: 'user', text: 'hi' }]));
    const q2 = `with history ${Math.random()}`;
    await service.sendMessage('orgA', 'u1', 's1', q2);
    await service.sendMessage('orgA', 'u1', 's1', q2);
    expect(converse).toHaveBeenCalledTimes(4);
  });
});

describe('feature flags on the coach (kill switches)', () => {
  const withFlags = async (flags, fn) => {
    process.env.FEATURE_FLAGS = JSON.stringify(flags);
    try {
      await fn();
    } finally {
      delete process.env.FEATURE_FLAGS;
    }
  };
  it('coachSemanticCache off: the same first question calls the agent every time', async () => {
    await withFlags({ coachSemanticCache: { enabled: false } }, async () => {
      const q = `flag off ${Math.random()}`;
      await service.sendMessage('orgA', 'u1', 's1', q);
      await service.sendMessage('orgA', 'u1', 's1', q);
      expect(converse).toHaveBeenCalledTimes(2);
    });
  });
  it('coachGrounding off: a reply citing an unretrieved chunk is passed through unchanged', async () => {
    converse.mockResolvedValue({ status: 'completed', reply: 'Cited [c:c9].', degraded: false, retrieved: [] });
    await withFlags({ coachGrounding: { enabled: false } }, async () => {
      expect((await service.sendMessage('orgA', 'u1', 's1', `grounding off ${Math.random()}`)).message).toBe('Cited [c:c9].');
    });
  });
});

describe('coach citation grounding (wired into sendMessage)', () => {
  it('keeps a reply citing a retrieved chunk', async () => {
    converse.mockResolvedValue({ status: 'completed', reply: 'You know Go [c:c1].', degraded: false, retrieved: [{ id: 'c1', text: 'Skills: Go' }] });
    const out = await service.sendMessage('orgA', 'u1', 's1', `grounded ${Math.random()}`);
    expect(out.message).toBe('You know Go [c:c1].');
  });

  it('replaces a reply citing an unretrieved chunk with an abstention, and does not cache it', async () => {
    converse.mockResolvedValue({ status: 'completed', reply: 'You led a team of 40 [c:c9].', degraded: false, retrieved: [{ id: 'c1', text: 'Skills: Go' }] });
    const q = `fabricated ${Math.random()}`;
    const out = await service.sendMessage('orgA', 'u1', 's1', q);
    expect(out.message).toMatch(/don't have enough information/);
    await service.sendMessage('orgA', 'u1', 's1', q);
    expect(converse).toHaveBeenCalledTimes(2);
  });
});

describe('coach SSE (route handler end to end)', () => {
  const serve = (handler) => {
    const server = http.createServer((req, res) => handler({ tenant: { id: 'orgA' }, user: { id: 'u1' }, params: { sessionId: 's1' }, body: { message: `stream ${Math.random()}` } }, res));
    return new Promise((r) => server.listen(0, () => r(server)));
  };

  it('streams the reply as events, then done', async () => {
    const server = await serve(controller.streamMessage);
    const text = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
    server.close();
    expect(text).toContain('"token":"Learn"');
    expect(text).toContain('event: done');
  });

  it('a client that is gone before the turn starts spends nothing: no model call', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const out = [];
    for await (const t of service.streamMessage('orgA', 'u1', 's1', 'hello', ctrl.signal)) out.push(t);
    expect(out).toEqual([]);
    expect(converse).not.toHaveBeenCalled();
  });

  it('a cancel mid-delivery stops the remaining events', async () => {
    converse.mockResolvedValue({ status: 'completed', reply: Array.from({ length: 500 }, (_, i) => `w${i}`).join(' '), degraded: false });
    const ctrl = new AbortController();
    const got = [];
    for await (const t of service.streamMessage('orgA', 'u1', 's1', `long ${Math.random()}`, ctrl.signal)) {
      got.push(t);
      if (got.length === 3) ctrl.abort();
    }
    expect(got.length).toBe(3);
  });
});

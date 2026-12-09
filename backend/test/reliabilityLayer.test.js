import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

const require = createRequire(import.meta.url);
const ledger = require('../src/ai/client/ledger');
const aiClient = require('../src/ai/client/aiClient');
const env = require('../src/config/env');
const { createSemanticCache } = require('../src/ai/cache/semanticCache');
const { pipeSse } = require('../src/ai/client/sseStream');

describe('call ledger', () => {
  beforeEach(() => ledger.reset());
  it('records each call with tokens, latency, and cost (null when unpriced)', () => {
    const saved = env.ai.pricing;
    env.ai.pricing = { groq: { in: 1, out: 2 } };
    ledger.record({ provider: 'groq', outcome: 'success', tokensIn: 1e6, tokensOut: 1e6, latencyMs: 10 });
    ledger.record({ provider: 'ollama', outcome: 'error', latencyMs: 5 });
    env.ai.pricing = saved;
    const t = ledger.totals();
    expect(t).toMatchObject({ calls: 2, tokensIn: 1e6, costUsd: 3, unpricedCalls: 1, latencyMs: 15 });
    expect(t.byProvider.ollama).toEqual({ calls: 1, errors: 1 });
  });
  it('is bounded', () => {
    for (let i = 0; i < 1100; i++) ledger.record({ provider: 'x', outcome: 'success' });
    expect(ledger.rows().length).toBe(1000);
  });
  it('aiClient.complete writes a ledger row for the stub call', async () => {
    ledger.reset();
    await aiClient.complete({ promptVersion: 'careerCoach.v2', messages: [], mock: () => ({ reply: 'hi', toolCall: null }), agent: true });
    expect(ledger.rows().some((r) => r.provider === 'stub' && r.outcome === 'success')).toBe(true);
  });
});

describe('semantic cache', () => {
  const embed = async (t) => (/resume|cv/i.test(t) ? [1, 0.05] : [0, 1]);
  it('hits on a near question, tracks hit rate, and never crosses scopes', async () => {
    const c = createSemanticCache({ embed, threshold: 0.95 });
    expect((await c.get('org1', 'improve my resume')).hit).toBe(false);
    await c.set('org1', 'improve my resume', 'ANSWER');
    expect(await c.get('org1', 'review my CV')).toMatchObject({ hit: true, value: 'ANSWER' });
    expect((await c.get('org2', 'review my CV')).hit).toBe(false); // other tenant
    expect((await c.get('org1', 'salary negotiation')).hit).toBe(false); // other meaning
    expect(c.hitRate()).toBeCloseTo(1 / 4);
  });
});

describe('SSE streaming end to end; cancel stops spend', () => {
  it('streams tokens then done', async () => {
    const server = http.createServer((req, res) => pipeSse(res, async function* () { yield 'a'; yield 'b'; }));
    await new Promise((r) => server.listen(0, r));
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/`)).text();
    server.close();
    expect(body).toContain('data: {"token":"a"}');
    expect(body).toContain('data: {"token":"b"}');
    expect(body).toContain('event: done');
  });
  it('a client that disconnects aborts the source: it stops producing', async () => {
    let produced = 0;
    let finished;
    const done = new Promise((r) => { finished = r; });
    const server = http.createServer((req, res) => {
      pipeSse(res, async function* (signal) {
        for (let i = 0; i < 1000 && !signal.aborted; i++) { produced += 1; yield `t${i}`; await new Promise((r) => setTimeout(r, 10)); }
      }).then(finished);
    });
    await new Promise((r) => server.listen(0, r));
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`, { signal: ctrl.signal });
    const reader = res.body.getReader();
    await reader.read();
    ctrl.abort();
    const out = await done;
    const at = produced;
    await new Promise((r) => setTimeout(r, 100));
    server.close();
    expect(out.cancelled).toBe(true);
    expect(produced).toBe(at); // nothing more was spent after the cancel was observed
    expect(produced).toBeLessThan(50);
  });
});

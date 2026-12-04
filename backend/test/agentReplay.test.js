import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { z } = require('zod');
const { runAgent } = require('../src/ai/runtime/runtime');
const { defineTool } = require('../src/ai/runtime/tool');
const { scriptedModel } = require('../src/ai/runtime/scriptedModel');
const { createMemoryStore } = require('../src/ai/runtime/memoryStore');
const { replayRun } = require('../src/ai/runtime/replay');
const { registry } = require('../src/lib/metrics');

// AGT-01: a stored run replays to the same tool-call sequence; the runtime reports metrics.
const ctx = { orgId: 'org-1', userId: 'user-1', role: 'seeker' };
const lookup = (handler) =>
  defineTool({ name: 'lookup', description: 'd', permission: 'coaching:read', input: z.object({ key: z.string() }), output: z.object({ value: z.number() }), handler });
const agent = (tools) => ({
  name: 'replaytest',
  tools,
  build: () => ({ promptVersion: 'x', buildMessages: () => [], mock: () => ({}), fallback: () => 'fb' }),
});

async function record(tools, steps, budget) {
  const store = createMemoryStore();
  const model = scriptedModel(steps);
  const a = agent(tools);
  const result = await runAgent({ agent: a, input: {}, ctx, options: { store, complete: model.complete, budget } });
  return { a, result, run: store.runs.get(result.runId) };
}

describe('replay', () => {
  it('reproduces a successful tool sequence', async () => {
    const { a, run } = await record([lookup(async () => ({ value: 1 }))], [
      { toolCall: { name: 'lookup', args: { key: 'a' } }, usage: { tokensIn: 10, tokensOut: 1 } },
      { toolCall: { name: 'lookup', args: { key: 'b' } }, usage: { tokensIn: 10, tokensOut: 1 } },
      { reply: 'done' },
    ]);
    const replay = await replayRun({ agent: a, run, ctx });
    expect(replay.differences).toEqual([]);
    expect(replay.expected.asked.map((c) => c.args.key)).toEqual(['a', 'b']);
  });

  it('reproduces invalid arguments, a tool error and a budget end', async () => {
    const { a, run, result } = await record([lookup(async () => { throw new Error('boom'); })], [
      { toolCall: { name: 'lookup', args: {} } },
      { toolCall: { name: 'lookup', args: { key: 'a' } } },
      { toolCall: { name: 'lookup', args: { key: 'b' } } },
    ], { maxSteps: 3 });
    expect(result).toMatchObject({ status: 'budget_exceeded', reason: 'max_steps' });
    const replay = await replayRun({ agent: a, run, ctx });
    expect(replay.differences).toEqual([]);
    expect(replay.expected.outcomes.map((o) => o.outcome)).toContain('invalid_arguments');
  });

  it('reports a difference when the recorded sequence is altered', async () => {
    const { a, run } = await record([lookup(async () => ({ value: 1 }))], [
      { toolCall: { name: 'lookup', args: { key: 'a' } } },
      { reply: 'done' },
    ]);
    const tampered = JSON.parse(JSON.stringify(run));
    tampered.status = 'budget_exceeded';
    tampered.reason = 'max_steps';
    const replay = await replayRun({ agent: a, run: tampered, ctx });
    expect(replay.match).toBe(false);
  });
});

describe('metrics', () => {
  it('appear on the registry after runs', async () => {
    await record([lookup(async () => ({ value: 1 }))], [{ toolCall: { name: 'lookup', args: { key: 'a' } } }, { reply: 'ok' }]);
    await record([lookup(async () => ({ value: 1 }))], [{ toolCall: { name: 'lookup', args: { key: 'a' } } }], { maxSteps: 1 });
    const text = await registry.metrics();
    expect(text).toMatch(/agent_runs_total\{agent="replaytest",status="completed",reason="answered"\} [1-9]/);
    expect(text).toMatch(/agent_runs_total\{agent="replaytest",status="budget_exceeded",reason="max_steps"\} [1-9]/);
    expect(text).toMatch(/agent_budget_exhausted_total\{agent="replaytest",budget="max_steps"\} [1-9]/);
    expect(text).toMatch(/agent_tool_calls_total\{agent="replaytest",tool="lookup",outcome="ok"\} [1-9]/);
    expect(text).toMatch(/agent_run_steps_count\{agent="replaytest"\} [1-9]/);
  });
});

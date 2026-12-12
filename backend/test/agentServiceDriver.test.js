import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { z } = require('zod');
const env = require('../src/config/env');
const aiClient = require('../src/ai/client/aiClient');
const { runAgent, resumeRun } = require('../src/ai/runtime/runtime');
const { defineTool } = require('../src/ai/runtime/tool');
const { createMemoryStore } = require('../src/ai/runtime/memoryStore');
const { verifyRunToken } = require('../src/ai/agentCallback/runToken');
const careerCoachService = require('../src/ai/services/careerCoach.service');

// ADR 0013 group 2c: the agent's step loop runs in the AI service; the AgentRun record, the role, the tool list and every write stay in
// Node, and anything the service cannot serve is finished by the JavaScript loop.
const ctx = { orgId: 'org-1', userId: 'user-1', role: 'seeker' };

const lookup = defineTool({ name: 'lookup', description: 'look something up', permission: 'coaching:read', input: z.object({}), output: z.object({ value: z.number() }), handler: async () => ({ value: 42 }) });
const saveGoal = defineTool({
  name: 'saveGoal', description: 'save a goal', permission: 'coaching:read', write: true,
  input: z.object({ title: z.string() }), output: z.object({ saved: z.boolean() }),
  describe: (a) => `Save the goal "${a.title}"`, handler: async () => ({ saved: true }),
});
const agent = {
  name: 'careerCoach', // the call-back resolves the agent by name; this test double only needs the driver's contract
  pythonAgent: true,
  resumable: true,
  tools: [lookup, saveGoal],
  build: (input) => ({
    promptVersion: 'careerCoach.v2',
    buildMessages: (toolResult) => careerCoachService.buildMessages({ message: input.message, history: [], retrievedContext: [], toolResult }),
    turn: () => ({ kind: 'careerCoach', message: input.message, history: [], retrievedContext: [], toolResult: null, earlierSummary: null }),
    fallback: () => 'deterministic fallback',
  }),
};

const served = (over = {}) => JSON.parse(JSON.stringify({
  ok: true, status: 'completed', reason: 'answered', degraded: false, reply: 'from the service',
  usage: { steps: 2, toolCalls: 1, tokensIn: 150, tokensOut: 15, activeMs: 30 },
  steps: [
    { index: 0, type: 'model', promptVersion: 'careerCoach.v2', provider: 'groq', model: 'm', tokensIn: 100, tokensOut: 10, latencyMs: 5, output: { kind: 'tool_calls', toolCalls: [{ name: 'lookup', args: {} }] } },
    { index: 1, type: 'tool', tool: 'lookup', args: '{}', attempts: 1, outcome: 'ok', latencyMs: 2 },
    { index: 2, type: 'model', promptVersion: 'careerCoach.v2', provider: 'groq', model: 'm', tokensIn: 50, tokensOut: 5, latencyMs: 4, output: { kind: 'reply', preview: 'from the service' } },
  ],
  state: { results: [{ tool: 'lookup', ok: true, data: { value: 42 } }], calls: ['lookup:{}'], toolErrors: {}, untrusted: false },
  ...over,
}));

let fetchMock;
let saved;
beforeEach(() => {
  saved = { url: env.aiService.url, secret: env.aiService.secret, agent: env.aiService.flags.agent };
  Object.assign(env.aiService, { url: 'http://ai-service.test', secret: 'driver-test-secret' });
  env.aiService.flags.agent = true;
  vi.spyOn(aiClient, 'providerChain').mockReturnValue(['groq', 'stub']);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  Object.assign(env.aiService, { url: saved.url, secret: saved.secret });
  env.aiService.flags.agent = saved.agent;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const answers = (...bodies) => bodies.forEach((b) => fetchMock.mockResolvedValueOnce({ status: 200, json: async () => b }));
const sentBody = (n = 0) => JSON.parse(fetchMock.mock.calls[n][1].body);
const run = (options = {}, input = { message: 'What next?' }) => {
  const store = createMemoryStore();
  return runAgent({ agent, input, ctx, options: { store, ...options } }).then((result) => ({ result, store }));
};

describe('a run served by the AI service', () => {
  it('records the service\'s steps in Node, numbered by Node, and finishes the run from its answer', async () => {
    answers(served());
    const { result, store } = await run();
    expect(result).toMatchObject({ status: 'completed', reason: 'answered', reply: 'from the service', degraded: false });
    const stored = store.runs.get(result.runId);
    expect(stored.steps.map((s) => [s.index, s.type])).toEqual([[0, 'model'], [1, 'tool'], [2, 'model']]);
    expect(stored.usage).toMatchObject({ steps: 2, toolCalls: 1, tokensIn: 150, tokensOut: 15 });
    expect(stored.status).toBe('completed');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('http://ai-service.test/v1/agent/run');
  });

  it('sends no tenant id, user id or role, and a token bound to this run, tenant and user', async () => {
    answers(served());
    const { result } = await run();
    const body = sentBody();
    const text = JSON.stringify(body);
    expect(text).not.toContain('org-1');
    expect(text).not.toContain('user-1');
    expect(Object.keys(body).sort()).toEqual(['agent', 'budget', 'callbackToken', 'chain', 'input', 'runId', 'tools']);
    expect(body.runId).toBe(result.runId);
    const claims = verifyRunToken(body.callbackToken);
    expect(claims).toMatchObject({ rid: result.runId, org: 'org-1', usr: 'user-1', agent: 'careerCoach' });
    expect(body.tools.map((t) => [t.name, t.write, t.permitted])).toEqual([['lookup', false, true], ['saveGoal', true, true]]);
  });

  it('tells the service which tools the caller\'s role may not use, without sending the role', async () => {
    answers(served());
    const store = createMemoryStore();
    await runAgent({ agent, input: { message: 'hi' }, ctx: { ...ctx, role: 'nobody' }, options: { store } });
    expect(sentBody().tools.every((t) => t.permitted === false)).toBe(true);
    expect(JSON.stringify(sentBody())).not.toContain('nobody');
  });

  it('stores a pause with the description Node builds, and runs no write', async () => {
    answers(served({ status: 'awaiting_approval', reason: null, reply: undefined, steps: [], pending: { tool: 'saveGoal', args: { title: 'Learn testing' } }, state: { results: [], calls: ['saveGoal:{"title":"Learn testing"}'], toolErrors: {}, untrusted: false } }));
    const { result, store } = await run({ allowWrites: true });
    expect(result).toMatchObject({ status: 'awaiting_approval', pending: { tool: 'saveGoal', description: 'Save the goal "Learn testing"', args: { title: 'Learn testing' } } });
    const stored = store.runs.get(result.runId);
    expect(stored.status).toBe('awaiting_approval');
    expect(stored.pending.state.calls).toEqual(['saveGoal:{"title":"Learn testing"}']);
    expect(sentBody().allowWrites).toBe(true);
  });

  it('a budget the service reports is answered with Node\'s deterministic fallback, marked degraded', async () => {
    answers(served({ status: 'budget_exceeded', reason: 'max_steps', reply: undefined }));
    const { result } = await run();
    expect(result).toMatchObject({ status: 'budget_exceeded', reason: 'max_steps', degraded: true, reply: 'deterministic fallback' });
  });

  it('resuming after an approval sends the state, usage and step index so the loop continues where it stopped', async () => {
    answers(served({ status: 'awaiting_approval', reason: null, reply: undefined, steps: [], pending: { tool: 'saveGoal', args: { title: 'T' } }, state: { results: [], calls: ['saveGoal:{"title":"T"}'], toolErrors: {}, untrusted: false }, usage: { steps: 1, toolCalls: 0, tokensIn: 40, tokensOut: 4, activeMs: 9 } }));
    const { result, store } = await run({ allowWrites: true });
    const claimed = store.runs.get(result.runId);
    answers(served({ usage: { steps: 2, toolCalls: 1, tokensIn: 60, tokensOut: 6, activeMs: 3 }, steps: [] }));
    const resumed = await resumeRun({ agent, run: { ...claimed, _id: result.runId }, decision: 'approve', ctx, options: { store } });
    expect(resumed).toMatchObject({ status: 'completed', reply: 'from the service' });
    const body = sentBody(1);
    expect(body.allowWrites).toBe(true);
    expect(body.resume.state.results).toEqual([{ tool: 'saveGoal', ok: true, data: { saved: true } }]); // the write ran in Node; its outcome went back
    expect(body.resume.usage).toMatchObject({ steps: 1, tokensIn: 40 });
    expect(body.resume.stepIndex).toBe(2); // the approval step and the tool step Node recorded (the paused run had none of its own here)
  });
});

describe('everything the service cannot serve is finished by the JavaScript loop', () => {
  const ranLocally = (result, store) => {
    expect(result).toMatchObject({ status: 'completed', reply: expect.stringContaining('Thanks for sharing that.') });
    expect(store.runs.get(result.runId).steps.every((s) => s.provider !== 'groq')).toBe(true);
  };

  it('the flag off: the service is never called', async () => {
    env.aiService.flags.agent = false;
    const { result, store } = await run();
    ranLocally(result, store);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a caller that injects its own model keeps the JavaScript loop', async () => {
    const { result } = await run({ complete: async () => ({ reply: 'injected', toolCall: null }) });
    expect(result.reply).toBe('injected');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a 500', () => fetchMock.mockResolvedValue({ status: 500, json: async () => ({}) })],
    ['the service unreachable', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
    ['ok:false (call-back failed or every provider failed)', () => answers({ ok: false, error: { code: 'callback_failed', message: 'The tool call-back failed.' } })],
    ['an answer that breaks the contract', () => answers({ ok: true, status: 'mystery' })],
  ])('%s', async (_name, arrange) => {
    arrange();
    const { result, store } = await run();
    ranLocally(result, store);
    expect(store.runs.get(result.runId).usage.steps).toBe(1);
  });

  it('a chain with no real provider never leaves Node', async () => {
    aiClient.providerChain.mockReturnValue(['stub']);
    const { result } = await run();
    expect(result.reply).toContain('Thanks for sharing that.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a request that breaks the contract is not sent', async () => {
    const { result, store } = await run({}, { message: 'x'.repeat(100001) }); // longer than the contract allows
    ranLocally(result, store);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

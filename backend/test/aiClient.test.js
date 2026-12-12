import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const aiClient = require('../src/ai/client/aiClient');
const { runAgent } = require('../src/ai/runtime/runtime');
const { defineTool } = require('../src/ai/runtime/tool');
const { createMemoryStore } = require('../src/ai/runtime/memoryStore');
const careerCoachService = require('../src/ai/services/careerCoach.service');
const { z } = require('zod');

describe('aiClient.complete (stub provider)', () => {
  it('returns mock output that matches the schema', async () => {
    const out = await aiClient.complete({
      promptVersion: 'interviewGenerator.v1',
      messages: [],
      mock: () => ({ questions: [{ question: 'q', rationale: 'r' }] }),
    });
    expect(out.questions).toHaveLength(1);
  });

  it('rejects a mock that drifts from the schema', async () => {
    await expect(
      aiClient.complete({
        promptVersion: 'resumeReviewer.v1',
        messages: [],
        mock: () => [{ section: 'x' }], // old bare-array shape
      })
    ).rejects.toBeInstanceOf(aiClient.AiOutputError);
  });

  it('treats prompts without a schema as text', async () => {
    const out = await aiClient.complete({ promptVersion: 'atsScorer.v1', messages: [], mock: () => 'fine' });
    expect(out).toBe('fine');
  });
});

describe('the agent runtime over the real aiClient (stub provider)', () => {
  const ctx = { orgId: 'o1', userId: 'u1', role: 'seeker' };
  const run = (agent, input = {}, options = {}) => runAgent({ agent, input, ctx, options: { store: createMemoryStore(), ...options } });

  it('runs a tool, then answers from its result', async () => {
    let handlerCalls = 0;
    const tool = defineTool({
      name: 'saveGoal',
      description: 'd',
      permission: 'coaching:read',
      input: z.object({ title: z.string() }),
      output: z.object({ saved: z.boolean() }),
      handler: async () => {
        handlerCalls++;
        return { saved: true };
      },
    });
    const agent = {
      name: 't',
      tools: [tool],
      build: ({ message }) => ({
        promptVersion: 'careerCoach.v2',
        buildMessages: (toolResult) => careerCoachService.buildMessages({ message, history: [], retrievedContext: [], toolResult }),
      }),
    };

    const result = await run(agent, { message: 'Save my goal: learn docker' });

    expect(handlerCalls).toBe(1);
    expect(result).toMatchObject({ status: 'completed', reason: 'answered', reply: 'Done. I saved that goal.' });
    expect(result.usage.steps).toBe(2);
  });

  it('validates structured agent replies', async () => {
    await expect(
      aiClient.complete({
        promptVersion: 'learningRecommender.v2',
        messages: [],
        agent: true,
        mock: () => ({ reply: { items: [{ skill: 'sql' }] }, toolCall: null }),
      })
    ).rejects.toBeInstanceOf(aiClient.AiOutputError);
  });
});

describe('aiClient usage stats', () => {
  it('counts calls and latencies, and resets', async () => {
    aiClient.resetStats();
    await aiClient.complete({ promptVersion: 'atsScorer.v1', messages: [], mock: () => 'ok' });
    await aiClient.complete({ promptVersion: 'atsScorer.v1', messages: [], mock: () => 'ok' });
    const stats = aiClient.getStats();
    expect(stats.calls).toBe(2);
    expect(stats.errors).toBe(0);
    expect(stats.latenciesMs).toHaveLength(2);

    aiClient.resetStats();
    expect(aiClient.getStats().calls).toBe(0);
  });

  it('counts schema failures as output errors', async () => {
    aiClient.resetStats();
    await expect(
      aiClient.complete({ promptVersion: 'resumeReviewer.v1', messages: [], mock: () => [{ bad: true }] })
    ).rejects.toBeInstanceOf(aiClient.AiOutputError);
    const stats = aiClient.getStats();
    expect(stats.errors).toBe(1);
    expect(stats.outputErrors).toBe(1);
  });
});

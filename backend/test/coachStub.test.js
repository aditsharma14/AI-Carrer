import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const stubProvider = require('../src/ai/client/providers/stubProvider');
const careerCoachService = require('../src/ai/services/careerCoach.service');
const careerCoachAgent = require('../src/ai/agents/careerCoachAgent');

const replyFor = (message, toolResult = null, retrievedContext = []) =>
  stubProvider.complete({
    promptVersion: 'careerCoach.v2',
    messages: careerCoachService.buildMessages({ message, history: [], retrievedContext, toolResult }),
    agent: true,
  });

describe('the coach stub', () => {
  it.each([
    ['Save my goal: Become a staff engineer', 'Become a staff engineer'],
    ['save a goal:   Learn Rust ', 'Learn Rust'],
    ['SAVE GOAL: Ship a side project', 'Ship a side project'],
  ])('proposes the saveGoal tool for %j', async (message, title) => {
    const result = await replyFor(message);
    expect(result.content).toEqual({ reply: null, toolCall: { name: 'saveGoal', args: { title } } });
  });

  it.each(['What should I improve?', 'Please save my goal', 'I want to save my goal: x and more? no', 'Save my goal:', 'Save my goal:   ', 'my goal: Save my goal: x'])(
    'does not propose a goal for %j',
    async (message) => {
      const result = await replyFor(message);
      expect(result.content.toolCall).toBeNull();
      expect(typeof result.content.reply).toBe('string');
    }
  );

  it('says it saved the goal once the tool has run, and does not propose again', async () => {
    const result = await replyFor('Save my goal: x', { saved: true, goalId: 'g1' });
    expect(result.content).toEqual({ reply: 'Done. I saved that goal.', toolCall: null });
  });

  it('caps the title at 200 characters', async () => {
    const result = await replyFor(`Save my goal: ${'a'.repeat(201)}`);
    expect(result.content.toolCall).toBeNull();
  });

  it('the agent no longer carries a mock callback and keeps a plain budget fallback', () => {
    const built = careerCoachAgent.agent.build({ message: 'Save my goal: x', history: [], retrievedContext: [] });
    expect(built.mock).toBeUndefined();
    expect(typeof built.fallback()).toBe('string');
  });
});

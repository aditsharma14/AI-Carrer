import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { mockReply } = require('../src/ai/services/careerCoach.service');
const careerCoachAgent = require('../src/ai/agents/careerCoachAgent');

// The stub proposes a goal only for an explicit "Save my goal: ..." message, so an end-to-end test can drive the approval flow
// without a model. Every other message keeps the old canned reply.
describe('the coach stub', () => {
  it.each([
    ['Save my goal: Become a staff engineer', 'Become a staff engineer'],
    ['save a goal:   Learn Rust ', 'Learn Rust'],
    ['SAVE GOAL: Ship a side project', 'Ship a side project'],
  ])('proposes the saveGoal tool for %j', (message, title) => {
    expect(mockReply({ message })).toEqual({ reply: null, toolCall: { name: 'saveGoal', args: { title } } });
  });

  it.each(['What should I improve?', 'Please save my goal', 'I want to save my goal: x and more? no', 'Save my goal:', 'Save my goal:   ', 'my goal: Save my goal: x'])(
    'keeps the canned reply and proposes nothing for %j',
    (message) => {
      const out = mockReply({ message });
      expect(out.toolCall).toBeNull();
      expect(typeof out.reply).toBe('string');
    }
  );

  it('says it saved the goal once the tool has run, and does not propose again', () => {
    expect(mockReply({ message: 'Save my goal: x', toolResult: { saved: true, goalId: 'g1' } })).toEqual({ reply: 'Done. I saved that goal.', toolCall: null });
  });

  it('caps the title at 200 characters', () => {
    expect(mockReply({ message: `Save my goal: ${'a'.repeat(201)}` }).toolCall).toBeNull();
  });

  it('the agent passes the tool result to the stub, and its fallback is always a plain reply', () => {
    const built = careerCoachAgent.agent.build({ message: 'Save my goal: x', history: [], retrievedContext: [] });
    expect(built.mock(null).toolCall.name).toBe('saveGoal');
    expect(built.mock({ saved: true, goalId: 'g' }).reply).toMatch(/saved/);
    expect(typeof built.fallback()).toBe('string');
  });
});

import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { fitHistory, estimateTokens } = require('../src/ai/context/historyWindow');

// AI-01: the conversation sent to the model is cut to a token budget, and the coach keeps answering.
const turns = (n, size = 200) =>
  Array.from({ length: n }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', text: `${i % 2 === 0 ? 'question' : 'answer'} ${i} ${'x'.repeat(size)}` }));

describe('fitHistory', () => {
  it('leaves a short conversation untouched and adds no summary', () => {
    const messages = turns(4, 20);
    const window = fitHistory(messages, { maxTokens: 3000 });
    expect(window.history).toEqual(messages);
    expect(window.earlierSummary).toBeNull();
    expect(window.dropped).toBe(0);
  });

  it('keeps a very long conversation within the budget, newest messages first, with a summary of what was dropped', () => {
    const messages = turns(2000); // about 100,000 tokens of history
    const budget = 3000;
    const window = fitHistory(messages, { maxTokens: budget });
    expect(window.tokens).toBeLessThanOrEqual(budget);
    const sent = window.history.reduce((sum, m) => sum + estimateTokens(m.text), 0) + (window.earlierSummary ? estimateTokens(window.earlierSummary) : 0);
    expect(sent).toBeLessThanOrEqual(budget);
    expect(window.history.at(-1)).toEqual(messages.at(-1)); // the latest turn is always kept
    expect(window.history.length).toBeLessThan(messages.length);
    expect(window.dropped + window.history.length).toBe(messages.length);
    expect(window.earlierSummary).toMatch(/earlier messages not shown/);
  });

  it('bounds one enormous message so it cannot crowd out the rest', () => {
    const messages = [...turns(6, 50), { role: 'user', text: 'y'.repeat(400_000) }];
    const window = fitHistory(messages, { maxTokens: 3000 });
    expect(window.tokens).toBeLessThanOrEqual(3000);
    expect(window.history.at(-1).text.length).toBeLessThan(10_000);
    expect(window.history.length).toBeGreaterThan(1);
  });

  it('is the same however long the history is: the bound does not grow with the conversation', () => {
    const a = fitHistory(turns(500), { maxTokens: 2000 });
    const b = fitHistory(turns(50_000), { maxTokens: 2000 });
    expect(a.tokens).toBeLessThanOrEqual(2000);
    expect(b.tokens).toBeLessThanOrEqual(2000);
  });
});

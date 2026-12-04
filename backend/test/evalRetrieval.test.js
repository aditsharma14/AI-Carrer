import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { runRetrieval } = require('../eval/suites/retrieval');

// A two-dimensional "embedding" that knows two topics, so the semantic side is checkable by hand.
const topicVector = (text) => (/\b(react|frontend|ui)\b/i.test(text) ? [1, 0] : [0, 1]);
const fakeAi = { embedMany: async (texts) => texts.map(topicVector) };

const resumes = [
  { id: 'r1', text: 'Frontend engineer. Built React interfaces.', archetype: 'frontend', style: 'plain' },
  { id: 'r2', text: 'Backend engineer. Built Python data pipelines.', archetype: 'backend', style: 'plain' },
  { id: 'r3', text: 'I never worked with React. Mostly bookkeeping.', archetype: 'decoy', style: 'plain' },
];
const jobs = [{ id: 'j1', title: 'Frontend Engineer', requiredSkills: ['react'], description: 'Build React user interfaces for the frontend.' }];
const relevance = { j1: { r1: 3, r2: 0, r3: 0 } };

describe('retrieval eval suite', () => {
  it('scores every method on every query and puts the labeled fit first', async () => {
    const result = await runRetrieval({ resumes, jobs, relevance, aiClient: fakeAi });
    expect(result.metrics.queries).toBe(2); // a description and a skills line
    for (const method of ['keyword', 'tfidf', 'bm25', 'embeddings', 'hybrid']) {
      expect(result.metrics[`${method}.recall5`]).toBe(1);
      expect(result.metrics[`${method}.mrr`]).toBe(1);
    }
    expect(result.metrics['bm25.ndcg10']).toBe(1);
    expect(result.metrics['hybrid.ndcg10']).toBe(1);
  });

  it('reports a wrong ranking as worse, and lists the query in the error analysis', async () => {
    // Every query points at the "other" topic, so the semantic ranking is deliberately wrong.
    const wrongSemantics = { embedMany: async (texts, { inputType }) => texts.map((t) => (inputType === 'query' ? [0, 1] : topicVector(t))) };
    const result = await runRetrieval({ resumes, jobs, relevance, aiClient: wrongSemantics });
    expect(result.metrics['embeddings.mrr']).toBeLessThan(1);
    expect(result.metrics['bm25.mrr']).toBe(1); // lexical does not depend on the embedder
    expect(result.worstTen.length).toBeGreaterThan(0);
    expect(result.worstTen[0]).toMatchObject({ relevantResumes: 1 });
    expect(result.worstTen[0].ndcg10).toHaveProperty('hybrid');
  });

  it('does not score a query that has no relevant resume', async () => {
    const none = { j1: { r1: 0, r2: 0, r3: 0 } };
    const result = await runRetrieval({ resumes, jobs, relevance: none, aiClient: fakeAi });
    expect(result.metrics.scorableQueries).toBe(0);
  });
});

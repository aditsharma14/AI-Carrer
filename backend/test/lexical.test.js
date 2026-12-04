import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { tokenize, termSpans, bm25Rank, coverage } = require('../src/ai/rag/lexical');
const { reciprocalRankFusion } = require('../src/ai/rag/fusion');

describe('tokenize', () => {
  it('keeps skill-shaped tokens whole and drops stopwords', () => {
    expect(tokenize('Experience with Node.js, C++ and C# at the company')).toEqual(['node.js', 'c++', 'c#', 'company']);
  });
});

describe('bm25Rank', () => {
  const docs = [
    { id: 'a', text: 'react react dashboards in typescript' },
    { id: 'b', text: 'python data pipelines' },
    { id: 'c', text: 'react' },
  ];
  it('ranks documents with more of the query higher and skips documents with none', () => {
    const ranked = bm25Rank('react typescript', docs);
    expect(ranked.map((r) => r.id)).toEqual(['a', 'c']);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
  });
  it('weights a rare term above a common one', () => {
    const pool = [
      { id: '1', text: 'react kubernetes' },
      { id: '2', text: 'react' },
      { id: '3', text: 'react' },
      { id: '4', text: 'react' },
    ];
    expect(bm25Rank('react kubernetes', pool)[0].id).toBe('1');
  });
  it('is empty for an empty query or pool, and deterministic on ties', () => {
    expect(bm25Rank('', docs)).toEqual([]);
    expect(bm25Rank('react', [])).toEqual([]);
    expect(bm25Rank('go', [{ id: 'y', text: 'go' }, { id: 'x', text: 'go' }]).map((r) => r.id)).toEqual(['x', 'y']);
  });
});

describe('termSpans and coverage', () => {
  it('returns offsets into the exact text', () => {
    const text = 'Built React apps with TypeScript';
    const spans = termSpans(text, ['react', 'typescript']);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(['React', 'TypeScript']);
  });
  it('coverage is the share of distinct query terms present', () => {
    expect(coverage(['react', 'go', 'react'], 'we use react')).toBe(0.5);
    expect(coverage([], 'x')).toBe(0);
  });
});

describe('reciprocalRankFusion', () => {
  it('rewards agreement between lists and tolerates a document missing from one', () => {
    const fused = reciprocalRankFusion([['a', 'b', 'c'], ['b', 'a', 'd']]);
    expect(fused.map((f) => f.id).slice(0, 2).sort()).toEqual(['a', 'b']);
    expect(fused.find((f) => f.id === 'd').ranks).toEqual([null, 3]);
    expect(fused.find((f) => f.id === 'c').ranks).toEqual([3, null]);
  });
  it('uses positions only: the same order gives the same fused score whatever the underlying scales', () => {
    expect(reciprocalRankFusion([['x', 'y']])[0].score).toBeCloseTo(1 / 61);
  });
});

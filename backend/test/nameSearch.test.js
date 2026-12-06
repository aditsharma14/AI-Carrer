import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { matchesName, findNameMatches } = require('../src/modules/retrieval/nameSearch');

describe('candidate name search (R-33 follow-up)', () => {
  it.each([
    ['Sahil Reddy', 'Sahil Reddy', true],
    ['sahil', 'Sahil Reddy', true],
    ['REDDY', 'Sahil Reddy', true],
    ['reddy sahil', 'Sahil Reddy', true], // order does not matter
    ['sah red', 'Sahil Reddy', true], // prefixes
    ['sahil node.js', 'Sahil Reddy', false], // "node" and "js" are not part of the name
    ['ahil', 'Sahil Reddy', false], // the beginning of a word, not the middle
    ['Sahil Reddy Jr', 'Sahil Reddy', false], // every query word must be in the name
    ['josé', 'José García', true],
    ['garcia', 'José García', false], // no accent folding: stated, not hidden
    ['李', '李 雷', true],
    ['', 'Sahil Reddy', false],
    ['sahil', '', false],
    ['sahil', null, false],
  ])('query %j against %j is %s', (query, name, expected) => {
    expect(matchesName(query, name)).toBe(expected);
  });

  it('lists only matching candidates, by name, and respects the limit', () => {
    const candidates = [
      { candidateId: 'c3', name: 'Sahil Zed' },
      { candidateId: 'c1', name: 'Sahil Adams' },
      { candidateId: 'c2', name: 'Kavya Iyer' },
      { candidateId: 'c4', name: undefined },
    ];
    expect(findNameMatches('sahil', candidates, 10).map((c) => c.candidateId)).toEqual(['c1', 'c3']);
    expect(findNameMatches('sahil', candidates, 1).map((c) => c.candidateId)).toEqual(['c1']);
    expect(findNameMatches('nobody', candidates, 10)).toEqual([]);
  });

  it('matches on the name only: a score or resume text on the candidate is never searched', () => {
    const candidate = { candidateId: 'c1', name: 'Sahil Reddy', score: 0.9, resumeText: 'Node.js and Redis' };
    expect(findNameMatches('0.9', [candidate], 5)).toEqual([]);
    expect(findNameMatches('node', [candidate], 5)).toEqual([]);
  });
});

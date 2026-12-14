import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { tokenize } = require('../src/ai/rag/lexical');
const { tokenizeReference } = require('../scripts/perf-tokenize');
const { forAll } = require('./helpers/property');

describe('tokenize: the faster implementation is the same function as the reference (D5)', () => {
  it('returns the same tokens in the same order on 400 random texts (fixed seeds, replayable)', () => {
    forAll({ seed: 20261214, runs: 400 }, (g) => g.para(10), (text) => {
      expect(tokenize(text)).toEqual(tokenizeReference(text));
    });
  });
  it('agrees on the edge cases: empty, null, one letter, one digit, symbols, skill-shaped tokens, stopwords only', () => {
    for (const t of ['', null, undefined, 'a', '7', 'x y z', 'C++ C# node.js ci/cd k8s', 'the and of', '!!!', 'A1 b2 3c', 'Node.JS, REACT; python3']) {
      expect(tokenize(t), JSON.stringify(t)).toEqual(tokenizeReference(t));
    }
    expect(tokenize('b 7 x')).toEqual(['b', 'x']); // a single digit is dropped, a single letter is kept ('a' is a stopword)
  });
});

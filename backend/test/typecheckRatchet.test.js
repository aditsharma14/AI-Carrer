import { describe, it, expect } from 'vitest';
import ratchet from '../scripts/typecheck-ratchet.js';
const { parseErrors, compare } = ratchet;

describe('typecheck ratchet', () => {
  it('counts tsc errors per file', () => {
    const out = [
      'backend/src/a.js(1,2): error TS7006: Parameter x implicitly has an any type.',
      'backend/src/a.js(3,4): error TS7031: Binding element.',
      'backend/src/b.js(9,1): error TS2339: Property.',
      'Found 3 errors.',
    ].join('\n');
    expect(parseErrors(out)).toEqual({ 'backend/src/a.js': 2, 'backend/src/b.js': 1 });
  });
  it('flags a new file with errors and an increase, and reports improvements', () => {
    const { worse, better } = compare({ a: 3, c: 1, d: 0 }, { a: 2, b: 4, d: 0 });
    expect(worse.sort()).toEqual(['a: 3 errors, baseline 2', 'c: 1 errors, baseline 0']);
    expect(better).toEqual(['b: 0 errors, baseline 4']);
  });
});

import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { escapeRegex, titleSearchFilter, MAX_SEARCH_LENGTH } = require('../src/lib/search');

describe('search text with a NUL byte (Schemathesis: GET /jobs?search=%00 was a 500 from MongoDB)', () => {
  it('never reaches the regular expression: control characters are dropped', () => {
    expect(escapeRegex('a\u0000b')).toBe('ab');
    expect(titleSearchFilter('\u0000').$regex).toBe('');
    expect(titleSearchFilter('dev\u0000ops\u0007').$regex).toBe('devops');
  });
});

describe('SEC-07: job search is matched literally', () => {
  it('escapes every regular-expression metacharacter', () => {
    expect(escapeRegex('c++ (a+)+$ [x] a.b *')).toBe('c\\+\\+ \\(a\\+\\)\\+\\$ \\[x\\] a\\.b \\*');
  });

  it('produces an expression that matches the literal text only', () => {
    const { $regex, $options } = titleSearchFilter('c++');
    const re = new RegExp($regex, $options);
    expect(re.test('Senior C++ Engineer')).toBe(true);
    expect(re.test('Senior C Engineer')).toBe(false);
  });

  it('does not let a catastrophic pattern act as a pattern', () => {
    const re = new RegExp(titleSearchFilter('(a+)+$').$regex, 'i');
    const started = Date.now();
    expect(re.test('a'.repeat(5000) + '!')).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('a wildcard is not a wildcard', () => {
    const re = new RegExp(titleSearchFilter('.*').$regex, 'i');
    expect(re.test('Backend Engineer')).toBe(false);
  });

  it('caps the search length', () => {
    const { $regex } = titleSearchFilter('x'.repeat(MAX_SEARCH_LENGTH * 3));
    expect($regex.length).toBe(MAX_SEARCH_LENGTH);
  });
});

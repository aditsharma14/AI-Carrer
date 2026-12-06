import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { maskResumeText } = require('../src/ai/privacy/maskAttributes');
const cases = require('./fixtures/maskingWiderCases.json');

const mask = (text) => maskResumeText(text, { enabled: true });

// R-37 widening: a surname-first name ("Reddy, Sahil") and a name that is not on the first line. Expected strings are written
// by hand from the rules in ADR 0014, not copied from the output. The same inputs are in the golden the Python port is held to.
describe('R-37: surname-first names', () => {
  it.each(cases.masked.filter((c) => c.group === 'surname-first'))('masks $label', ({ input, expected }) => {
    expect(mask(input)).toBe(expected);
  });
  it('masks the other order of the same name when it repeats later', () => {
    expect(mask('Reddy, Sahil\nBackend Engineer\nReferences from Sahil Reddy.')).toBe('[NAME]\nBackend Engineer\nReferences from [NAME].');
  });
});

describe('R-37: a name that is not on the first line', () => {
  it.each(cases.masked.filter((c) => c.group === 'later line'))('masks $label', ({ input, expected }) => {
    expect(mask(input)).toBe(expected);
  });
  it('masks a later repeat of that name too', () => {
    expect(mask('RESUME\nSahil Reddy\nChef\nSigned, Sahil Reddy')).toBe('RESUME\n[NAME]\nChef\nSigned, [NAME]');
  });
});

describe('R-37: lines that must NOT be taken for a name by the widened rules', () => {
  it.each(cases.untouched)('leaves $label alone', ({ input }) => {
    expect(mask(input)).toBe(input);
  });
  it('masks the header name but not the section heading under it', () => {
    expect(mask('Sahil Reddy\nKey Achievements\nChef')).toBe('[NAME]\nKey Achievements\nChef');
  });
  it('does not look past the fourth non-empty line', () => {
    const input = 'RESUME\n+91 98765 43210\nsahil@example.com\nhttps://example.com\nSahil Reddy\nChef';
    expect(mask(input)).toContain('Sahil Reddy');
  });
  it('is idempotent on every widened case', () => {
    for (const c of cases.masked) expect(mask(mask(c.input)), c.label).toBe(mask(c.input));
  });
});

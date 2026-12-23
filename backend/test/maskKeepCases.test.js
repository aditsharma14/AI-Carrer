import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { maskResumeText, maskForProvider } = require('../src/ai/privacy/maskAttributes');
const cases = require('./fixtures/maskingKeepCases.json');
const achievements = require('../eval/heldout/achievementLines');

// Closing pass after audit round 2, item 1: real resume content that masking used to destroy. A street word that is only a PART of a sentence
// ("Led 5 Google Drive integrations") must never turn the whole sentence into [ADDRESS], and a bare 10-digit number followed by a quantity
// word or a currency ("8500000000 rows", "7500000000 INR") is not a phone. Keeping real content wins over masking an address.
describe('masking leaves real achievement lines alone', () => {
  it.each(cases.untouched)('leaves alone: $input', ({ input }) => {
    expect(maskResumeText(input, { enabled: true })).toBe(input);
    expect(maskForProvider(input, { enabled: true })).toBe(input);
  });
  it.each(achievements)('leaves alone (frozen set of 40): %s', (line) => {
    expect(maskResumeText(line, { enabled: true })).toBe(line);
    expect(maskForProvider(line, { enabled: true })).toBe(line);
  });
  it.each(cases.masked)('still masks: $input', ({ input, output }) => {
    expect(maskResumeText(input, { enabled: true })).toBe(output);
    expect(maskForProvider(input, { enabled: true })).toBe(output);
  });
});

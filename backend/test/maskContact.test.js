import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { maskContactDetails } = require('../src/ai/privacy/maskContact');
const { maskResumeText } = require('../src/ai/privacy/maskAttributes');
const cases = require('./fixtures/maskingContactCases.json');

// Audit round 1, M5: a phone number and a street address reached the model and the embedder untouched.
describe('phone and address masking', () => {
  it.each(cases.masked)('masks: $input', ({ input, output }) => {
    expect(maskResumeText(input, { enabled: true })).toBe(output);
  });

  it.each(cases.untouched)('leaves alone: $input', ({ input }) => {
    expect(maskContactDetails(input)).toBe(input);
  });

  it('is idempotent', () => {
    for (const { input } of cases.masked) {
      const once = maskResumeText(input, { enabled: true });
      expect(maskResumeText(once, { enabled: true })).toBe(once);
    }
  });

  it('is idempotent on two numbers written back to back (a property test found this)', () => {
    const once = maskResumeText('+1 555 123 4567+1 555 123 4567', { enabled: true });
    expect(maskResumeText(once, { enabled: true })).toBe(once);
  });

  it('does nothing when masking is switched off', () => {
    expect(maskResumeText('Call 555-0143', { enabled: false })).toBe('Call 555-0143');
  });
});

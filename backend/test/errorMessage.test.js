import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { errorMessage } = require('../src/lib/errorMessage');

// A catch clause can receive anything (a string, null, a plain object), so reading `.message` blindly is a type error and, for null, a crash
// inside the error handler. This is the one place that reads it.
describe('errorMessage', () => {
  it('returns the message of an Error', () => expect(errorMessage(new Error('boom'))).toBe('boom'));
  it('returns the message of an Error subclass', () => expect(errorMessage(new TypeError('bad'))).toBe('bad'));
  it('returns the message of an error-shaped object (what some libraries throw)', () => expect(errorMessage({ message: 'shaped', code: 'E' })).toBe('shaped'));
  it('returns a thrown string as it is', () => expect(errorMessage('plain')).toBe('plain'));
  it('never throws for null, undefined, numbers or objects without a message', () => {
    expect(errorMessage(null)).toBe('null');
    expect(errorMessage(undefined)).toBe('undefined');
    expect(errorMessage(42)).toBe('42');
    expect(errorMessage({})).toBe('[object Object]');
  });
});

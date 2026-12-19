import { describe, it, expect } from 'vitest';
import { MESSAGES, messageFor } from './errorMessages';
import catalog from '../../../../backend/src/lib/errorCodes.json';

describe('error code mapping', () => {
  it('every backend error code has a user message, and every message is for a real code', () => {
    const client = ['NETWORK_ERROR', 'UNKNOWN'];
    expect(Object.keys(MESSAGES).sort()).toEqual([...Object.keys(catalog), ...client].sort());
  });
  it('no message leaks technical text', () => {
    for (const m of Object.values(MESSAGES))
      expect(m).not.toMatch(/stack|undefined|status code|Error:|\bat \w+\./i);
  });
  it('known codes use our wording; unknown 4xx keep the server text; 5xx never do', () => {
    expect(messageFor({ code: 'RATE_LIMITED', message: 'x' })).toBe(MESSAGES.RATE_LIMITED);
    expect(messageFor({ code: 'NEW_CODE', status: 422, message: 'Pick a date' })).toBe(
      'Pick a date'
    );
    expect(messageFor({ code: 'NEW_CODE', status: 500, message: 'boom at db.js:3' })).toBe(
      MESSAGES.UNKNOWN
    );
  });
});

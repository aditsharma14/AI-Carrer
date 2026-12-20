import { describe, it, expect } from 'vitest';
import { STATUSES, TRANSITIONS, STATUS_LABEL, STATUS_VARIANT, allowedNext } from './transitions';

describe('pipeline transitions (frontend copy)', () => {
  it('has a label, a colour and a rule for every status', () => {
    for (const status of STATUSES) {
      expect(/** @type {any} */ (STATUS_LABEL)[status]).toBeTruthy();
      expect(/** @type {any} */ (STATUS_VARIANT)[status]).toBeTruthy();
      expect(TRANSITIONS).toHaveProperty(status);
    }
  });

  it('offers one step forward or rejection, and nothing from a final stage', () => {
    expect(allowedNext('applied')).toEqual(['screening', 'rejected']);
    expect(allowedNext('offered')).toEqual(['hired', 'rejected']);
    expect(allowedNext('hired')).toEqual([]);
    expect(allowedNext('rejected')).toEqual([]);
    expect(allowedNext('unknown')).toEqual([]);
  });

  it('only ever points at statuses that exist', () => {
    for (const targets of Object.values(TRANSITIONS))
      for (const t of targets) expect(STATUSES).toContain(t);
  });
});

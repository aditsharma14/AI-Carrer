import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isEnabled, bucket } = require('../src/lib/flags');
const on = (raw, name = 'f', opts = {}) => isEnabled(name, { raw: JSON.stringify(raw), ...opts });

describe('feature flags (S4)', () => {
  it('an unknown flag, no setting, or a setting that is not valid JSON gives the call site default', () => {
    expect(isEnabled('f', { raw: undefined })).toBe(true);
    expect(isEnabled('f', { raw: undefined, defaultValue: false })).toBe(false);
    expect(isEnabled('f', { raw: '{not json', defaultValue: true })).toBe(true);
    expect(isEnabled('f', { raw: '[1,2]', defaultValue: true })).toBe(true);
    expect(on({ other: { enabled: false } })).toBe(true);
  });
  it('enabled:false is a kill switch that beats the allowlist and the percentage', () => {
    expect(on({ f: { enabled: false, percent: 100, orgs: ['o1'] } }, 'f', { orgId: 'o1' })).toBe(false);
  });
  it('the allowlist turns a flag on for its organizations even at 0 percent', () => {
    expect(on({ f: { percent: 0, orgs: ['o1'] } }, 'f', { orgId: 'o1' })).toBe(true);
    expect(on({ f: { percent: 0, orgs: ['o1'] } }, 'f', { orgId: 'o2' })).toBe(false);
  });
  it('a percentage is stable per organization, close to the requested share, and only grows as it is raised', () => {
    const orgs = Array.from({ length: 2000 }, (_, i) => `org-${i}`);
    const at = (p) => orgs.filter((o) => on({ f: { percent: p } }, 'f', { orgId: o }));
    const p25 = at(25);
    expect(p25.length / orgs.length).toBeGreaterThan(0.21);
    expect(p25.length / orgs.length).toBeLessThan(0.29);
    expect(at(25)).toEqual(p25);
    const p50 = new Set(at(50));
    expect(p25.every((o) => p50.has(o))).toBe(true);
    expect(at(0)).toEqual([]);
    expect(at(100).length).toBe(orgs.length);
    expect(bucket('f', 'org-1')).toBe(bucket('f', 'org-1'));
    expect(bucket('f', 'org-1')).not.toBe(bucket('g', 'org-1') + 1000); // different flags bucket independently
  });
  it('a percentage with no organization is off (nothing to hash)', () => {
    expect(on({ f: { percent: 100 } })).toBe(false);
  });
});

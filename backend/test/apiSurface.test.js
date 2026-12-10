import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { surface, FILE } = require('../scripts/api-snapshot');
const { deprecated } = require('../src/middleware/deprecation.middleware');

const recorded = JSON.parse(fs.readFileSync(FILE, 'utf8')).routes;

describe('public API surface (S4)', () => {
  const now = surface();
  it('no recorded route has disappeared: removing one is a breaking change that goes through deprecation first', () => {
    expect(recorded.filter((r) => !now.includes(r)), 'removed routes (see docs/API_EVOLUTION.md)').toEqual([]);
  });
  it('a new route is recorded on purpose: run `node scripts/api-snapshot.js --write` and review the diff', () => {
    expect(now.filter((r) => !recorded.includes(r)), 'new routes not in test/fixtures/apiSurface.json').toEqual([]);
  });
  it('the surface is not empty and is sorted and unique', () => {
    expect(recorded.length).toBeGreaterThan(30);
    expect(recorded).toEqual([...new Set(recorded)].sort());
  });
});

describe('deprecated() marks a route without changing it', () => {
  const run = (mw) => {
    const headers = {};
    let nexted = false;
    mw({ path: '/old' }, { set: (k, v) => void (headers[k] = v) }, () => (nexted = true));
    return { headers, nexted };
  };
  it('sets Deprecation, Sunset (HTTP date) and the successor Link, then continues', () => {
    const { headers, nexted } = run(deprecated({ sunset: '2027-06-30T00:00:00Z', successor: '/api/v1/new' }));
    expect(headers).toEqual({ Deprecation: 'true', Sunset: 'Wed, 30 Jun 2027 00:00:00 GMT', Link: '</api/v1/new>; rel="successor-version"' });
    expect(nexted).toBe(true);
  });
  it('counts the call, and refuses a sunset that is not a date', async () => {
    const { registry } = require('../src/lib/metrics');
    run(deprecated({ sunset: '2027-06-30', route: '/old-route' }));
    expect(await registry.getSingleMetricAsString('api_deprecated_calls_total')).toMatch(/route="\/old-route"} 1/);
    expect(() => deprecated({ sunset: 'someday' })).toThrow(/sunset/);
  });
});

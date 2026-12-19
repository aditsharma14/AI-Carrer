// Phase 3: the committed cache measurement (docs/measurements/cache-*-stub.json, produced by eval/cache-measure.js) must describe a run
// in which the cache did exactly what it is built to do: one provider call per distinct key, every other request served from the cache.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '../../docs/measurements');
const file = fs.readdirSync(dir).filter((f) => /^cache-.*-stub\.json$/.test(f)).sort().pop();
const m = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));

describe('cache measurement (stub provider, seeded workload)', () => {
  it('without the cache every request is a provider call', () => {
    expect(m.withoutCache.providerCalls).toBe(m.workload.requests);
  });
  it('with the cache there is one provider call per distinct resume and the rest are hits', () => {
    expect(m.withCache.providerCalls).toBe(m.workload.distinctResumes);
    expect(m.providerCallsAvoided).toBe(m.workload.requests - m.workload.distinctResumes);
    expect(m.hitRate).toBeCloseTo(m.providerCallsAvoided / m.workload.requests, 3);
  });
  it('says plainly that the workload is an assumption and that stub time is not a latency claim', () => {
    expect(m.workload.distribution).toContain('assumption');
    expect(m.note).toContain('not a latency claim');
  });
});

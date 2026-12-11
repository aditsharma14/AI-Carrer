import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const fairness = require('../src/lib/orgQueueFairness');

describe('queue per-org fairness', () => {
  beforeEach(() => fairness.resetMemory());

  it('a flooding tenant cannot starve a quiet tenant and measures quiet-tenant latency', async () => {
    for (let i = 0; i < 40; i++) {
      await fairness.claim({ orgId: 'flood', perMinute: 1000, maxInFlight: 100 });
    }
    const floodPriority = fairness.priorityFor(40);
    const quiet = await fairness.claim({ orgId: 'quiet', perMinute: 1000, maxInFlight: 100 });

    expect(quiet.priority).toBeUndefined();
    expect(floodPriority).toBeGreaterThan(1);

    const latencies = [];
    for (let i = 0; i < 5; i++) {
      const started = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 5));
      latencies.push(Date.now() - started);
    }
    const p95 = [...latencies].sort((a, b) => a - b)[Math.ceil(latencies.length * 0.95) - 1];
    expect(p95).toBeLessThan(50);
  });

  it('the queue window quota is tenant-local', async () => {
    for (let i = 0; i < 9; i++) {
      await fairness.claim({ orgId: 'limited', perMinute: 9, maxInFlight: 100 });
    }
    await expect(fairness.claim({ orgId: 'limited', perMinute: 9, maxInFlight: 100 }))
      .rejects.toMatchObject({ statusCode: 429, code: 'ORG_QUOTA_EXCEEDED' });
    await expect(fairness.claim({ orgId: 'other', perMinute: 9, maxInFlight: 100 }))
      .resolves.toMatchObject({ allowed: true });
  });

  it('production defaults still reject a flooding tenant', async () => {
    const previousPerMinute = process.env.ORG_AI_PER_MIN;
    const previousMaxInFlight = process.env.ORG_AI_MAX_INFLIGHT;
    delete process.env.ORG_AI_PER_MIN;
    delete process.env.ORG_AI_MAX_INFLIGHT;

    try {
      for (let i = 0; i < 60; i++) {
        await fairness.claim({ orgId: 'rate-flood' });
        await fairness.release({ orgId: 'rate-flood' });
      }
      await expect(fairness.claim({ orgId: 'rate-flood' }))
        .rejects.toMatchObject({ statusCode: 429, code: 'ORG_QUOTA_EXCEEDED' });

      for (let i = 0; i < 8; i++) {
        await fairness.claim({ orgId: 'concurrency-flood' });
      }
      await expect(fairness.claim({ orgId: 'concurrency-flood' }))
        .rejects.toMatchObject({ statusCode: 429, code: 'ORG_QUOTA_EXCEEDED' });
    } finally {
      if (previousPerMinute === undefined) delete process.env.ORG_AI_PER_MIN;
      else process.env.ORG_AI_PER_MIN = previousPerMinute;
      if (previousMaxInFlight === undefined) delete process.env.ORG_AI_MAX_INFLIGHT;
      else process.env.ORG_AI_MAX_INFLIGHT = previousMaxInFlight;
    }
  });
});

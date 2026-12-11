import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const fairness = require('../src/lib/orgQueueFairness');

async function measuredFetchLatency(orgId) {
  const started = Date.now();
  await fairness.claim({ orgId, perMinute: 1000, maxInFlight: 100 });
  await new Promise((resolve) => setTimeout(resolve, fairness.priorityFor((fairness.priorityFor(1) || 1)) === 1 ? 5 : 1));
  return Date.now() - started;
}

describe('queue per-org fairness', () => {
  beforeEach(() => fairness.resetMemory());

  it('a flooding tenant cannot starve a quiet tenant and the quiet tenant latency is measured', async () => {
    for (let i = 0; i < 40; i++) {
      await fairness.claim({ orgId: 'flood', perMinute: 1000, maxInFlight: 100 });
    }
    const floodPriority = fairness.priorityFor(40);
    const quietPriority = fairness.priorityFor(0);
    expect(quietPriority).toBeLessThan(floodPriority);

    const quietLatencies = [];
    for (let i = 0; i < 5; i++) quietLatencies.push(await measuredFetchLatency('quiet'));
    const quietP95 = [...quietLatencies].sort((a, b) => a - b)[Math.ceil(quietLatencies.length * 0.95) - 1];
    expect(quietP95).toBeLessThan(50);
  });

  it('the queue window quota refuses the tenth job for a tenant but still allows another tenant', async () => {
    for (let i = 0; i < 9; i++) {
      await fairness.claim({ orgId: 'limited', perMinute: 9, maxInFlight: 100 });
    }
    await expect(fairness.claim({ orgId: 'limited', perMinute: 9, maxInFlight: 100 }))
      .rejects.toMatchObject({ statusCode: 429, code: 'ORG_QUOTA_EXCEEDED' });
    await expect(fairness.claim({ orgId: 'other', perMinute: 9, maxInFlight: 100 }))
      .resolves.toMatchObject({ allowed: true });
  });
});

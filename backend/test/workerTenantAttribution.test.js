import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const aiJobRepository = require('../src/modules/aiJobs/aiJob.repository');
const { runAiJob } = require('../src/queue/runAiJob');
const { currentTenant } = require('../src/lib/requestContext');
const metrics = require('../src/lib/metrics');
const env = require('../src/config/env');

// R7 gap closed: a queue job runs inside its tenant's context, so AI spend made by the worker lands on that tenant, not on "none".
const sample = async (name, labels) => {
  const text = await metrics.registry.metrics();
  const wanted = Object.entries(labels).map(([k, v]) => `${k}="${v}"`);
  const line = text.split('\n').find((l) => l.startsWith(`${name}{`) && wanted.every((w) => l.includes(w)));
  return line ? Number(line.split(' ').pop()) : 0;
};

beforeEach(() => { env.ai.pricing = { groq: { in: 1, out: 1 } }; });
afterEach(() => { vi.restoreAllMocks(); env.ai.pricing = {}; });

function stubRepo() {
  vi.spyOn(aiJobRepository, 'claim').mockResolvedValue({ _id: 'aj' });
  vi.spyOn(aiJobRepository, 'complete').mockResolvedValue({ _id: 'aj' });
  vi.spyOn(aiJobRepository, 'markFailed').mockResolvedValue({});
  vi.spyOn(aiJobRepository, 'release').mockResolvedValue({});
}

describe('queue worker tenant context', () => {
  it('the handler sees the job\'s organization as the current tenant, and the context ends with the job', async () => {
    stubRepo();
    let seen;
    await runAiJob('q', async () => { seen = currentTenant(); return {}; })({ data: { aiJobId: 'aj', orgId: 'org-worker-1', v: 1 }, attemptsMade: 0, opts: { attempts: 1 } });
    expect(seen).toBe('org-worker-1');
    expect(currentTenant()).toBeUndefined();
  });

  it('AI cost made inside a job is attributed to the job\'s tenant, not to "none"', async () => {
    stubRepo();
    const costOf = (t) => sample('tenant_ai_cost_usd_total', { tenant: t });
    const before = { tenant: await costOf('org-worker-2'), none: await costOf('none') };
    await runAiJob('q', async () => {
      metrics.observeAiCall({ provider: 'groq', outcome: 'success', tokensIn: 1_000_000, tokensOut: 1_000_000 });
      return {};
    })({ data: { aiJobId: 'aj', orgId: 'org-worker-2', v: 1 }, attemptsMade: 0, opts: { attempts: 1 } });
    expect((await costOf('org-worker-2')) - before.tenant).toBeCloseTo(2, 6);
    expect((await costOf('none')) - before.none).toBe(0);
  });

  it('two concurrent jobs of different tenants do not see each other\'s context', async () => {
    stubRepo();
    const seen = [];
    const job = (org, ms) => runAiJob('q', async () => { await new Promise((r) => setTimeout(r, ms)); seen.push([org, currentTenant()]); return {}; })({ data: { aiJobId: 'aj', orgId: org, v: 1 }, attemptsMade: 0, opts: { attempts: 1 } });
    await Promise.all([job('org-a', 30), job('org-b', 5)]);
    expect(seen.sort()).toEqual([['org-a', 'org-a'], ['org-b', 'org-b']]);
  });
});

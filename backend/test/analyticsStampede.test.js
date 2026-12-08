import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const analyticsService = require('../src/modules/analytics/analytics.service');
const analyticsRepository = require('../src/modules/analytics/analytics.repository');
const jobRepository = require('../src/modules/jobs/job.repository');
const applicationRepository = require('../src/modules/jobs/application.repository');
const { singleFlight, inFlightCount } = require('../src/lib/singleFlight');

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const app = (status) => ({ status, createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-11') });

// PERF-01: with the stored stats stale, N concurrent requests used to run N full recomputations (each loads every application).
describe('analytics recompute under concurrent requests (PERF-01)', () => {
  let count; // calls to the expensive step
  let upserts;

  beforeEach(() => {
    count = 0;
    upserts = 0;
    vi.spyOn(analyticsRepository, 'findByOrg').mockResolvedValue(null); // nothing stored: stale
    vi.spyOn(jobRepository, 'countByOrgAndStatus').mockImplementation(async () => {
      count += 1;
      await tick(40); // long enough for every caller to arrive while the first still runs
      return 3;
    });
    vi.spyOn(applicationRepository, 'listAllByOrg').mockResolvedValue([app('applied'), app('hired')]);
    vi.spyOn(analyticsRepository, 'upsert').mockImplementation(async (orgId, stats) => {
      upserts += 1;
      return { orgId, ...stats, computedAt: new Date() };
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('computes once for 25 concurrent identical requests, and all 25 get the same answer', async () => {
    const results = await Promise.all(Array.from({ length: 25 }, () => analyticsService.getOverview('org-1')));
    expect(count).toBe(1);
    expect(upserts).toBe(1);
    expect(new Set(results.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(results[0]).toMatchObject({ openJobs: 3, activeCandidates: 1 });
    expect(inFlightCount()).toBe(0); // nothing is left behind
  });

  it('shares the one computation across the three endpoints', async () => {
    await Promise.all([analyticsService.getOverview('org-1'), analyticsService.getHiringFunnel('org-1'), analyticsService.getTimeToHire('org-1')]);
    expect(count).toBe(1);
  });

  it('does not mix organizations: two organizations compute once each, concurrently', async () => {
    await Promise.all([analyticsService.getOverview('org-1'), analyticsService.getOverview('org-2'), analyticsService.getOverview('org-1'), analyticsService.getOverview('org-2')]);
    expect(count).toBe(2);
  });

  it('computes again later when the stats are stale again (nothing is cached by the lock)', async () => {
    await analyticsService.getOverview('org-1');
    await analyticsService.getOverview('org-1');
    expect(count).toBe(2); // findByOrg still answers "nothing stored" here, so each sequential call recomputes
  });

  it('serves fresh stored stats without computing', async () => {
    analyticsRepository.findByOrg.mockResolvedValue({ openJobs: 9, activeCandidates: 8, avgTimeToHireDays: 7, offerAcceptanceRate: 6, computedAt: new Date() });
    const results = await Promise.all(Array.from({ length: 10 }, () => analyticsService.getOverview('org-1')));
    expect(count).toBe(0);
    expect(results[0]).toEqual({ openJobs: 9, activeCandidates: 8, avgTimeToHireDays: 7, offerAcceptanceRate: 6 });
  });

  it('a failure reaches every waiting caller and is not remembered: the next request tries again', async () => {
    jobRepository.countByOrgAndStatus.mockImplementationOnce(async () => {
      count += 1;
      await tick(30);
      throw new Error('database hiccup');
    });
    const settled = await Promise.allSettled(Array.from({ length: 5 }, () => analyticsService.getOverview('org-1')));
    expect(settled.every((s) => s.status === 'rejected' && s.reason.message === 'database hiccup')).toBe(true);
    expect(count).toBe(1);
    expect(inFlightCount()).toBe(0);
    await expect(analyticsService.getOverview('org-1')).resolves.toMatchObject({ openJobs: 3 });
    expect(count).toBe(2);
  });
});

describe('singleFlight', () => {
  it('runs the function once per key while it is running and frees the key afterwards', async () => {
    const fn = vi.fn(async () => { await tick(); return 'v'; });
    const [a, b] = await Promise.all([singleFlight('k', fn), singleFlight('k', fn)]);
    expect([a, b]).toEqual(['v', 'v']);
    expect(fn).toHaveBeenCalledTimes(1);
    await singleFlight('k', fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

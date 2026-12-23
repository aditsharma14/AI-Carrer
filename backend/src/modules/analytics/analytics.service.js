const analyticsRepository = require('./analytics.repository');
const jobRepository = require('../jobs/job.repository');
const applicationRepository = require('../jobs/application.repository');
const { singleFlight } = require('../../lib/singleFlight');
const { redisSingleFlight } = require('../../lib/redisSingleFlight');
const { cacheConnection } = require('../../config/redis');

// How long a precomputed OrgStats doc is trusted before a read triggers a
// live recompute — the "dashboards read a small aggregate" steady state from
// docs/ARCHITECTURE.md §4.4, with a bounded staleness window rather than a
// cache that never refreshes itself.
const STALE_AFTER_MS = 15 * 60 * 1000;

const FUNNEL_STAGES = ['applied', 'screening', 'interviewing', 'offered', 'hired'];
const TIME_TO_HIRE_MONTHS = 6;

/**
 * @param {NativeDate} a
 * @param {NativeDate} b
 */
function daysBetween(a, b) {
  return (b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24);
}

/**
 * @param {NativeDate} date
 */
function monthKey(date) {
  return date.toISOString().slice(0, 7); // 'YYYY-MM' — stable, sortable, locale-independent
}

// Real aggregation over Job/Application — no AI involved. Done in
// application code over a fetched array rather than a Mongo aggregation
// pipeline for readability; at this project's scale that trade-off is fine,
// and a single $facet pipeline is the documented next step if an org's
// application volume ever makes this a hot path.
/**
 * @param {any} orgId
 */
async function computeOrgStats(orgId) {
  const [openJobs, applications] = await Promise.all([
    jobRepository.countByOrgAndStatus(orgId, 'open'),
    applicationRepository.listAllByOrg(orgId),
  ]);

  const activeCandidates = applications.filter((a) => !['hired', 'rejected', 'withdrawn'].includes(a.status)).length;

  const hired = applications.filter((a) => a.status === 'hired');
  const offeredOrHired = applications.filter((a) => a.status === 'offered' || a.status === 'hired');

  const avgTimeToHireDays = hired.length
    ? Math.round(hired.reduce((sum, a) => sum + daysBetween(a.createdAt, a.updatedAt), 0) / hired.length)
    : null;

  const offerAcceptanceRate = offeredOrHired.length
    ? Math.round((hired.length / offeredOrHired.length) * 100)
    : null;

  const stages = FUNNEL_STAGES.map((stage) => ({
    stage,
    count: applications.filter((a) => a.status === stage).length,
  }));

  const monthBuckets = new Map();
  for (const app of hired) {
    const key = monthKey(app.updatedAt);
    const bucket = monthBuckets.get(key) || [];
    bucket.push(daysBetween(app.createdAt, app.updatedAt));
    monthBuckets.set(key, bucket);
  }
  const points = [...monthBuckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-TIME_TO_HIRE_MONTHS)
    .map(([month, days]) => ({ month, avgDays: Math.round(days.reduce((/** @type {any} */ sum, /** @type {any} */ d) => sum + d, 0) / days.length) }));

  return {
    openJobs,
    activeCandidates,
    avgTimeToHireDays,
    offerAcceptanceRate,
    hiringFunnel: { stages },
    timeToHire: { points },
  };
}

// Single-flight per organization (PERF-01, TD-50): when the stored stats are stale, concurrent requests used to each load every
// application and recompute. In one process the first caller computes and the rest share its result; ACROSS instances a Redis lock
// does the same (a follower waits, then reads the stats the leader stored). With Redis down each instance computes for itself, as before.
const isFresh = (/** @type {(import("mongoose").Document<unknown, {}, { orgId: import("mongoose").Types.ObjectId; openJobs: number; activeCandidates: number; computedAt: NativeDate; avgTimeToHireDays?: number | null | undefined; offerAcceptanceRate?: number | null | undefined; hiringFunnel?: { stages: import("mongoose").Types.DocumentArray<{ stage?: string | null | undefined; count?: number | null | undefined; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { stage?: string | null | undefined; count?: number | null | undefined; }, {}, {}> & { stage?: string | null | undefined; count?: number | null | undefined; }>; } | null | undefined; timeToHire?: { points: import("mongoose").Types.DocumentArray<{ month?: string | null | undefined; avgDays?: number | null | undefined; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { month?: string | null | undefined; avgDays?: number | null | undefined; }, {}, {}> & { month?: string | null | undefined; avgDays?: number | null | undefined; }>; } | null | undefined; } & import("mongoose").DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ orgId: import("mongoose").Types.ObjectId; openJobs: number; activeCandidates: number; computedAt: NativeDate; avgTimeToHireDays?: number | null | undefined; offerAcceptanceRate?: number | null | undefined; hiringFunnel?: { stages: import("mongoose").Types.DocumentArray<{ stage?: string | null | undefined; count?: number | null | undefined; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { stage?: string | null | undefined; count?: number | null | undefined; }, {}, {}> & { stage?: string | null | undefined; count?: number | null | undefined; }>; } | null | undefined; timeToHire?: { points: import("mongoose").Types.DocumentArray<{ month?: string | null | undefined; avgDays?: number | null | undefined; }, import("mongoose").Types.Subdocument<import("mongodb").ObjectId, unknown, { month?: string | null | undefined; avgDays?: number | null | undefined; }, {}, {}> & { month?: string | null | undefined; avgDays?: number | null | undefined; }>; } | null | undefined; } & import("mongoose").DefaultTimestampProps & { _id: import("mongoose").Types.ObjectId; } & { __v: number; }, "id"> & import("mongoose").HydratedDocumentOverrides<{ id: string; }>) | null} */ cached) => cached && Date.now() - cached.computedAt.getTime() <= STALE_AFTER_MS;

/**
 * @param {any} orgId
 */
function getOrComputeStats(orgId) {
  return singleFlight(`org-stats:${orgId}`, async () => {
    const cached = await analyticsRepository.findByOrg(orgId);
    if (isFresh(cached)) return cached;

    let mine = null;
    await redisSingleFlight(cacheConnection, `org-stats:${orgId}`, async () => {
      const again = await analyticsRepository.findByOrg(orgId); // another instance may have stored it while we waited for the lock
      mine = isFresh(again) ? again : await analyticsRepository.upsert(orgId, await computeOrgStats(orgId));
      return true;
    }, { local: false });
    return mine || (await analyticsRepository.findByOrg(orgId)) || analyticsRepository.upsert(orgId, await computeOrgStats(orgId));
  });
}

/**
 * @param {any} orgId
 */
async function getOverview(orgId) {
  const stats = await getOrComputeStats(orgId);
  return {
    openJobs: stats.openJobs,
    activeCandidates: stats.activeCandidates,
    avgTimeToHireDays: stats.avgTimeToHireDays,
    offerAcceptanceRate: stats.offerAcceptanceRate,
  };
}

/**
 * @param {any} orgId
 */
async function getHiringFunnel(orgId) {
  const stats = await getOrComputeStats(orgId);
  return { stages: stats.hiringFunnel.stages };
}

/**
 * @param {any} orgId
 */
async function getTimeToHire(orgId) {
  const stats = await getOrComputeStats(orgId);
  return { points: stats.timeToHire.points };
}

module.exports = { computeOrgStats, getOverview, getHiringFunnel, getTimeToHire };

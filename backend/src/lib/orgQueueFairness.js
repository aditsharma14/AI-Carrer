const ApiError = require('./ApiError');
const { queueConnection } = require('../queue/connection');

const memoryWindow = new Map();
const memoryJobs = new Map();

function positive(value, fallback) {
  return Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
}

async function claim({ orgId, perMinute, maxInFlight }) {
  if (!orgId) return { allowed: true, count: 0 };
  const limit = positive(perMinute, positive(process.env.ORG_AI_PER_MIN, 60));
  const windowKey = `queue:org:${orgId}:window`;
  const activeKey = `queue:org:${orgId}:active`;

  if (queueConnection.status === 'ready') {
    const [windowCount, activeCount] = await Promise.all([
      queueConnection.incr(windowKey),
      queueConnection.incr(activeKey),
    ]);
    if (windowCount === 1) await queueConnection.pexpire(windowKey, 60_000);
    const activeLimit = positive(maxInFlight, positive(process.env.ORG_AI_MAX_INFLIGHT, 8));
    if (windowCount > limit || activeCount > activeLimit) {
      await queueConnection.decr(activeKey);
      throw new ApiError(429, 'ORG_QUOTA_EXCEEDED', 'Your organization has used its AI queue budget.');
    }
    return { allowed: true, count: activeCount };
  }

  const now = Date.now();
  let window = memoryWindow.get(orgId);
  if (!window || now - window.started >= 60_000) window = { started: now, count: 0 };
  window.count += 1;
  memoryWindow.set(orgId, window);
  const active = (memoryJobs.get(orgId) || 0) + 1;
  const activeLimit = positive(maxInFlight, positive(process.env.ORG_AI_MAX_INFLIGHT, 8));
  if (window.count > limit || active > activeLimit) {
    window.count -= 1;
    throw new ApiError(429, 'ORG_QUOTA_EXCEEDED', 'Your organization has used its AI queue budget.');
  }
  memoryJobs.set(orgId, active);
  return { allowed: true, count: active };
}

async function release({ orgId }) {
  if (!orgId) return;
  const activeKey = `queue:org:${orgId}:active`;
  if (queueConnection.status === 'ready') {
    const left = await queueConnection.decr(activeKey);
    if (left <= 0) await queueConnection.del(activeKey);
    return;
  }
  const left = Math.max(0, (memoryJobs.get(orgId) || 1) - 1);
  if (left === 0) memoryJobs.delete(orgId);
  else memoryJobs.set(orgId, left);
}

function priorityFor(count) {
  return Math.max(1, Math.min(100, 1 + (count || 0)));
}

async function queueOptions({ orgId }) {
  if (!orgId) return {};
  const result = await claim({
    orgId,
    perMinute: process.env.ORG_AI_PER_MIN,
    maxInFlight: process.env.ORG_AI_MAX_INFLIGHT,
  });
  return { priority: priorityFor(result.count - 1) };
}

function resetMemory() {
  memoryWindow.clear();
  memoryJobs.clear();
}

module.exports = { claim, release, priorityFor, queueOptions, resetMemory };

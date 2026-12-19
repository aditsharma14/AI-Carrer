const ApiError = require('./ApiError');

const memoryWindow = new Map();
const memoryJobs = new Map();

/**
 * @param {string | undefined} value
 * @param {number} fallback
 */
function positive(value, fallback) {
  return Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
}

/**
 * @param {{ orgId: any, perMinute: any, maxInFlight: any }} param0
 */
async function claim({ orgId, perMinute, maxInFlight }) {
  if (!orgId) return { allowed: true, count: 0, priority: undefined };
  const now = Date.now();
  let window = memoryWindow.get(orgId);
  if (!window || now - window.started >= 60_000) window = { started: now, count: 0 };

  window.count += 1;
  memoryWindow.set(orgId, window);

  const limit = positive(perMinute, positive(process.env.ORG_AI_PER_MIN, 60));
  const activeLimit = positive(maxInFlight, positive(process.env.ORG_AI_MAX_INFLIGHT, 8));
  const active = (memoryJobs.get(orgId) || 0) + 1;

  if (window.count > limit || active > activeLimit) {
    window.count -= 1;
    throw new ApiError(429, 'ORG_QUOTA_EXCEEDED', 'Your organization has used its AI queue budget.');
  }

  memoryJobs.set(orgId, active);
  return { allowed: true, count: active, priority: active > 1 ? Math.min(100, 100 - active) : undefined };
}

/**
 * @param {{ orgId: any }} param0
 */
async function release({ orgId }) {
  if (!orgId) return;
  const left = Math.max(0, (memoryJobs.get(orgId) || 1) - 1);
  if (left === 0) memoryJobs.delete(orgId);
  else memoryJobs.set(orgId, left);
}

/**
 * @param {number} count
 */
function priorityFor(count) {
  if (!count || count < 2) return undefined;
  return Math.min(100, 100 - count);
}

function resetMemory() {
  memoryWindow.clear();
  memoryJobs.clear();
}

module.exports = { claim, release, priorityFor, resetMemory };

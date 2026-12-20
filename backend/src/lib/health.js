// Two different questions, two endpoints (see app.js):
//
//   /health  (liveness)  "is the process alive?" Never touches a dependency,
//            so a Mongo or Redis outage can't make the orchestrator kill and
//            restart a perfectly healthy API in a loop.
//   /ready   (readiness) "should this instance receive traffic right now?"
//            Checks MongoDB and Redis, and flips to 503 the moment shutdown
//            starts so the load balancer drains it before connections close.

const CHECK_TIMEOUT_MS = 1500;

let shuttingDown = false;
function markShuttingDown() {
  shuttingDown = true;
}
// Test helper: module state would otherwise leak between tests.
function resetShuttingDown() {
  shuttingDown = false;
}
function isShuttingDown() {
  return shuttingDown;
}

/**
 * @param {any} promise
 * @param {any} label
 */
function withTimeout(promise, label) {
  /**
   * @type {string | number | NodeJS.Timeout | undefined}
   */
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} check timed out`)), CHECK_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Dependencies are resolved lazily (and can be injected in tests), so merely
// importing this file never opens a database or Redis connection.
function defaultDeps() {
  const env = require('../config/env');
  return {
    mongoose: require('../config/db').mongoose,
    redis: require('../config/redis').cacheConnection,
    // The queue producer connection is a separate Redis connection from the cache: either can be down alone (R3).
    queue: require('../queue/connection').queueConnection,
    // Optional capability: present only when the Python service is configured. Its absence never makes the API unready.
    aiService: env.aiService.url ? { url: env.aiService.url, breakerState: () => require('../ai/serviceClient').getBreakerState() } : null,
  };
}

/**
 * @param {{ mongoose: any }} param0
 */
async function checkMongo({ mongoose }) {
  // readyState 1 = connected. ping confirms the server actually answers.
  if (mongoose.connection.readyState !== 1) throw new Error('not connected');
  await mongoose.connection.db.admin().ping();
}

/**
 * @param {{ redis: any }} param0
 */
async function checkRedis({ redis }) {
  const reply = await redis.ping();
  if (reply !== 'PONG') throw new Error(`unexpected reply ${reply}`);
}

/**
 * @param {{ queue: any }} param0
 */
async function checkQueue({ queue }) {
  const reply = await queue.ping();
  if (reply !== 'PONG') throw new Error(`unexpected reply ${reply}`);
}

// The AI service is OPTIONAL: every capability has a JavaScript fallback (ADR 0013), so it being down makes the API degraded,
// never not-ready. Probes its liveness endpoint, cached for AI_PROBE_TTL_MS so a load balancer's probes do not become traffic.
const AI_PROBE_TTL_MS = 5000;
/** @type {{ at: number, error: string | null, url: string | null }} */
let aiProbe = { at: 0, error: null, url: null };
/**
 * @param {{ aiService?: any }} param0
 */
async function checkAiService({ aiService }, { now = Date.now, fetchImpl = (/** @type {Parameters<typeof fetch>} */ ...a) => fetch(...a) } = {}) {
  if (aiService.breakerState?.() === 'open') throw new Error('circuit breaker open');
  if (aiProbe.url === aiService.url && now() - aiProbe.at < AI_PROBE_TTL_MS) {
    if (aiProbe.error) throw new Error(aiProbe.error);
    return;
  }
  try {
    const res = await fetchImpl(`${aiService.url}/health`, { signal: AbortSignal.timeout(1000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    aiProbe = { at: now(), error: null, url: aiService.url };
  } catch (err) {
    aiProbe = { at: now(), error: errorMessage(err), url: aiService.url };
    throw err;
  }
}
const resetAiProbe = () => { aiProbe = { at: 0, error: null, url: null }; };

/**
 * @param {string} name
 * @param {{ (): Promise<void>; (): Promise<void>; (): Promise<void>; (): Promise<void>; (): any; }} fn
 */
async function runCheck(name, fn) {
  const start = Date.now();
  try {
    await withTimeout(fn(), name);
    return { name, ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return { name, ok: false, latencyMs: Date.now() - start, error: errorMessage(err) };
  }
}

async function readiness(deps = defaultDeps()) {
  if (shuttingDown) return { ready: false, status: 'shutting_down', checks: [] };

  const checks = await Promise.all([
    runCheck('mongodb', () => checkMongo(deps)),
    runCheck('redis', () => checkRedis(deps)),
    ...(deps.queue ? [runCheck('queue', () => checkQueue(deps))] : []),
    ...(deps.aiService ? [runCheck('ai-service', () => checkAiService(deps)).then((c) => ({ ...c, required: false }))] : []),
  ]);
  const ready = checks.filter((c) => /** @type {any} */ (c).required !== false).every((c) => c.ok);
  // Optional dependencies that are down: the API is up and serving (200) but running on fallbacks.
  const degraded = checks.filter((c) => /** @type {any} */ (c).required === false && !c.ok).map((c) => c.name);
  return { ready, status: ready ? 'ready' : 'degraded', degraded, checks };
}

module.exports = { readiness, checkAiService, resetAiProbe, markShuttingDown, resetShuttingDown, isShuttingDown };const { errorMessage } = require('./errorMessage');


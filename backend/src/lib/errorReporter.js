// R7. Optional error reporting to a Sentry-compatible endpoint. OFF by default: with no SENTRY_DSN nothing is sent anywhere and
// reportError() returns at once. When a DSN is set, server errors (5xx) are posted as Sentry "store" events with a short timeout;
// the reporter never throws, never delays a response, and has at most MAX_IN_FLIGHT posts outstanding (extra errors are dropped, counted).
//
// What leaves the process: the error type, the message and the stack with email-shaped strings masked (config/logger redact()), the
// request id, the tenant id (an opaque id), the route pattern and the environment. Never the request body, headers, cookies or user fields.
// The DSN is a credential: it comes from the environment only and is never logged.
const crypto = require('node:crypto');
const env = require('../config/env');
const { redact } = require('../config/logger');

const MAX_IN_FLIGHT = 5;
const TIMEOUT_MS = 2000;
let inFlight = 0;
const stats = { sent: 0, failed: 0, dropped: 0 };

// https://<public key>@<host>[:port]/<project id>  ->  { endpoint, key }
/**
 * @param {string | URL} dsn
 */
function parseDsn(dsn) {
  const u = new URL(dsn);
  const projectId = u.pathname.replace(/^\/+|\/+$/g, '').split('/').pop();
  if (!u.username || !projectId) throw new Error('SENTRY_DSN needs a public key and a project id');
  return { endpoint: `${u.protocol}//${u.host}/api/${projectId}/store/`, key: u.username };
}

/**
 * @param {{ message: any; name: any; stack: any; }} err
 * @param {{ requestId: any, tenant: any, route: any }} param1
 */
function buildEvent(err, /** @type {any} */ { requestId, tenant, route } = {}, environment = env.errorReporting.environment) {
  return {
    event_id: crypto.randomUUID().replaceAll('-', ''),
    timestamp: new Date().toISOString(),
    level: 'error',
    platform: 'node',
    environment,
    message: redact(String(err?.message ?? err)),
    exception: { values: [{ type: err?.name || 'Error', value: redact(String(err?.message ?? err)) }] },
    extra: { stack: redact(String(err?.stack ?? '')).split('\n').slice(0, 20).join('\n') },
    tags: { ...(requestId ? { requestId } : {}), ...(tenant ? { tenant: String(tenant) } : {}), ...(route ? { route } : {}) },
  };
}

/**
 * @param {any} err
 */
function reportError(err, context = {}, { dsn = env.errorReporting.dsn, fetchImpl = (/** @type {Parameters<typeof fetch>} */ ...a) => fetch(...a) } = {}) {
  if (!dsn) return false;
  if (inFlight >= MAX_IN_FLIGHT) { stats.dropped += 1; return false; }
  let target;
  try { target = parseDsn(dsn); } catch { stats.failed += 1; return false; }
  inFlight += 1;
  fetchImpl(target.endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sentry-auth': `Sentry sentry_version=7, sentry_client=ai-career/1, sentry_key=${target.key}` },
    body: JSON.stringify(buildEvent(err, /** @type {any} */ (context))),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
    .then((res) => { if (res.ok) stats.sent += 1; else stats.failed += 1; })
    .catch(() => { stats.failed += 1; })
    .finally(() => { inFlight -= 1; });
  return true;
}

const resetCounters = () => { inFlight = 0; stats.sent = 0; stats.failed = 0; stats.dropped = 0; }; // tests only

module.exports = { reportError, parseDsn, buildEvent, stats, resetCounters };

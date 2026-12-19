// R5. Slow-client limits for the API's HTTP server. Node's defaults leave a request open for 5 minutes, which is what a slowloris
// style client needs. Every long-running capability is queued (202 + poll), so no route legitimately needs a request open this long.
const LIMITS = {
  headersTimeoutMs: 30_000, // time to receive all request headers
  requestTimeoutMs: 120_000, // time to receive the whole request
  keepAliveTimeoutMs: 65_000, // above a typical load balancer's 60 s idle timeout, so the balancer closes first
};
// The JSON body limit app.js passes to express.json(); Express's default made explicit so a change is a visible diff.
const JSON_BODY_LIMIT = '100kb';

/**
 * @param {{ headersTimeout: number; requestTimeout: number; keepAliveTimeout: number; }} server
 */
function applyServerLimits(server, limits = LIMITS) {
  server.headersTimeout = limits.headersTimeoutMs;
  server.requestTimeout = limits.requestTimeoutMs;
  server.keepAliveTimeout = limits.keepAliveTimeoutMs;
  return server;
}

module.exports = { LIMITS, JSON_BODY_LIMIT, applyServerLimits };

const env = require('./env');

// Connection options for every Redis client (cache, queue producers, workers).
// Pure and free of side effects, so it can be tested without opening a
// connection; config/redis.js turns it into real clients.
function buildOptions(overrides = {}) {
  return {
    host: env.redis.host,
    port: env.redis.port,
    password: env.redis.password,
    // Managed Redis usually requires an encrypted connection; the server name
    // is needed for the certificate check.
    ...(env.redis.tls ? { tls: { servername: env.redis.host } } : {}),
    maxRetriesPerRequest: null, // required by BullMQ on any connection it owns
    ...overrides,
  };
}

// The AI-response cache is an optimisation, never a dependency: when Redis is
// down a cache read must fail fast so the caller can compute the answer itself.
// With ioredis' defaults a command made while Redis is unreachable waits in an
// offline queue and never settles (OPS-01), which hung every AI request.
//   - enableOfflineQueue: false  -> a command while disconnected rejects at once
//   - commandTimeout             -> a command sent to a stalled server rejects
//   - maxRetriesPerRequest: 1    -> a command is not retried indefinitely
// Not for queue connections: BullMQ needs maxRetriesPerRequest: null on any
// connection a Worker owns.
const CACHE_OPTIONS = { maxRetriesPerRequest: 1, commandTimeout: 1000, enableOfflineQueue: false };

module.exports = { buildOptions, CACHE_OPTIONS };

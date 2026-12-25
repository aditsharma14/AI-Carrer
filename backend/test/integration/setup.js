// Runs before every integration test file, and before any application module is
// imported (config/env.js reads the environment once, when first required).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { assertSafeIntegrationUri } = require('./support/safety');

// Deliberately a separate variable from MONGODB_URI: a developer's real
// connection string must never be picked up by accident.
assertSafeIntegrationUri(process.env.INTEGRATION_MONGODB_URI);

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.INTEGRATION_MONGODB_URI;
process.env.JWT_ACCESS_SECRET = 'integration-access-secret';
process.env.JWT_REFRESH_SECRET = 'integration-refresh-secret';
// Redis comes from REDIS_HOST / REDIS_PORT (defaults localhost:6379).
// AI stays on the stub so no integration test can reach a paid API.
// The auth limiter allows 20 attempts per 15 minutes; a test file legitimately signs in
// more often than that. The limiter itself is tested with its own options (rateLimit tests).
process.env.RATE_LIMIT_AUTH_MAX = '100000';
// Every test talks from 127.0.0.1, so the per-IP ceiling (3000 a minute) is reached by the 50x concurrency test.
process.env.RATE_LIMIT_IP_MAX = '100000';
// Real-DB integration files share an organization and can enqueue many jobs in a minute.
process.env.ORG_AI_PER_MIN = '10000';
process.env.ORG_AI_MAX_INFLIGHT = '1000';
process.env.AI_PROVIDER = 'stub';
process.env.EMBEDDING_PROVIDER = 'stub';
// 'dev': nothing is sent, and a test can read the whole message (the reset link) from the in-memory outbox.
process.env.EMAIL_PROVIDER = 'dev';
// Expected 5xx responses (see tenant.test.js) log their stack on purpose; keep
// the test output readable without hiding the assertions.
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

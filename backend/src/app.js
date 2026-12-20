const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const env = require('./config/env');
const requestId = require('./middleware/requestId.middleware');
const rateLimitTier = require('./middleware/rateLimit.middleware');
const errorHandler = require('./middleware/error.middleware');
const ApiError = require('./lib/ApiError');
const routes = require('./routes');
const { readiness } = require('./lib/health');
const { httpMetrics, metricsHandler } = require('./lib/metrics');
const { JSON_BODY_LIMIT } = require('./lib/serverLimits');

const app = express();

// Behind a hosting provider's proxy, read the real client address (see
// config/parsers.js). Must be set before any middleware that uses req.ip.
app.set('trust proxy', env.trustProxy);

// helmet first — security headers should apply to every response, including
// ones that error out before reaching a route.
app.use(/** @type {any} */ (helmet)());

// credentials: true + an explicit origin (never '*') — the refresh token
// travels as an httpOnly cookie (see identity.controller.js), and browsers
// refuse to send credentialed requests to a wildcard-CORS origin anyway.
app.use(cors({ origin: env.clientOrigin, credentials: true }));

// Ahead of rate limiting and body parsing on purpose — a load balancer can
// hit this every few seconds from multiple nodes, and it needs neither a
// JSON body nor a budget shared with real traffic.
// /health = liveness (process is up, touches nothing else).
// /ready  = readiness (MongoDB, Redis and the queue connection reachable, not shutting down). The AI service is optional: down means
//           a `degraded` list and still 200, because every capability has a JavaScript fallback.
app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));
// Prometheus scrape endpoint. Before rate limiting and body parsing, like the
// probes, so a scraper never competes with real traffic for its budget.
app.get('/metrics', metricsHandler);
// The API description, generated from the route table (openapi/build.js). Public like /health: it describes, it does not reveal data.
app.get('/api/v1/openapi.json', (req, res) => res.json(require('./openapi/build').build()));
app.get('/ready', async (req, res) => {
  const { ready, status, checks, degraded } = await readiness();
  res.status(ready ? 200 : 503).json({ status, ...(degraded?.length ? { degraded } : {}), checks });
});

// Ahead of body parsing so a malformed-JSON request still gets a requestId
// on its error response, not just well-formed ones.
app.use(requestId);
app.use((req, res, next) => {
  res.set('API-Version', '1'); // routes live under /api/v1; the policy for changing them is docs/API_EVOLUTION.md
  next();
});
app.use(httpMetrics);
app.use(morgan(env.nodeEnv === 'production' ? 'combined' : 'dev'));

// The one endpoint the Python AI service calls back into (ADR 0013). Before the general JSON parser, because it reads its own raw body to
// verify the service's HMAC, and outside the browser-facing stack: it is not authenticated like a user and 404s unless the agent flag is on.
app.use('/internal/agent-tools', require('./ai/agentCallback/agentToolCallback').router);

// Optional: serve the built frontend from this process (SERVE_FRONTEND_FROM_API). Existing files only, ahead of body parsing and the rate
// limit so page loads do not spend the API's budget; the index.html fallback for deep links is registered after the API routes below.
const frontend = env.serveFrontendFromApi ? require('./lib/frontendFromApi').createFrontend(env.frontendDistDir) : null;
if (frontend) app.use(frontend.assets);

app.use(require('./middleware/contentTypeGuard.middleware').rejectMalformedContentType);
app.use(express.json({ limit: JSON_BODY_LIMIT }));
app.use(cookieParser());

// First pass of the general limit: by IP, for every request, because nobody is
// authenticated yet. The second pass (by tenant + user) runs once the caller is known,
// in resolveTenant() or on the route itself. See rateLimit.middleware.js.
app.use(rateLimitTier('ip'));

// R7: the floor under the services' own audit events; see middleware/auditMutations.js.
app.use('/api/v1', require('./middleware/auditMutations'));

// DEMO_MODE only: refuse the actions that would change a shared demo account (modules/demo/demoGuard.middleware.js). A no-op otherwise.
app.use('/api/v1', require('./modules/demo/demoGuard.middleware'));

// Matches the frontend's axiosClient baseURL (http://localhost:4000/api/v1).
app.use('/api/v1', routes);

// After every API route, before the JSON 404: a non-API path that is not a file gets index.html. /api/* never does (see lib/frontendFromApi.js).
if (frontend) app.use(frontend.fallback);

app.use((req, res, next) => next(ApiError.notFound('Route')));

// Must be registered LAST — Express only treats a 4-argument middleware
// function as an error handler, and only one registered after everything
// else actually catches errors from everything else.
app.use(/** @type {any} */ (errorHandler));

module.exports = app;

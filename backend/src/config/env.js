require('dotenv').config();

const { parseTrustProxy, parseSameSite } = require('./parsers');
const { assertProductionSecrets } = require('./secrets');
const { assertValidEnv } = require('./envSchema');

// Anything the app cannot run without. If one of these is missing, we want
// the process to crash on boot — not 10 minutes into production traffic when
// some request finally exercises the code path that needed it.
const REQUIRED_VARS = ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];

function assertRequiredVarsExist() {
  const missing = REQUIRED_VARS.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required env var(s): ${missing.join(', ')}. Copy .env.example to .env and fill them in.`
    );
  }
}

assertRequiredVarsExist();

// Presence is not enough in production: a guessable signing key lets anyone
// forge tokens (SEC-01). Development and tests keep their convenient defaults.
if ((process.env.NODE_ENV || 'development') === 'production') {
  assertProductionSecrets({
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
  });
}

// Per-provider defaults. AI_MODEL / EMBEDDING_MODEL override the default
// for whichever provider is ACTIVE — so switching AI_PROVIDER without
// touching AI_MODEL still picks a model that provider actually serves.
const DEFAULT_CHAT_MODELS = {
  stub: 'stub',
  groq: 'llama-3.3-70b-versatile',
  huggingface: 'openai/gpt-oss-120b:fastest',
  ollama: 'llama3.1',
};

const DEFAULT_EMBEDDING_MODELS = {
  stub: 'stub-64',
  huggingface: 'BAAI/bge-small-en-v1.5',
  ollama: 'nomic-embed-text',
  aiservice: 'all-MiniLM-L6-v2@1110a24', // what the AI service's ONNX backend reports (ai_service/capabilities/embeddings/onnx.py); set EMBEDDING_MODEL=stub for its stub backend
};

// How to ask for JSON on OpenAI-compatible APIs (see openaiCompatibleProvider.js).
const DEFAULT_JSON_MODES = { groq: 'json_object', huggingface: 'none' };

// AI_PRICING is JSON, USD per million tokens per provider (see ai/client/pricing.js).
// Invalid JSON fails at boot instead of silently reporting no cost.
/**
 * @param {string | undefined} raw
 */
function parsePricing(raw) {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('AI_PRICING must be valid JSON, e.g. {"groq":{"in":0.59,"out":0.79}}');
  }
}

function buildEmailConfig() {
  const provider = process.env.EMAIL_PROVIDER || 'log';
  if (!['log', 'smtp', 'dev'].includes(provider)) throw new Error(`EMAIL_PROVIDER must be 'log', 'smtp' or 'dev', got '${provider}'`);
  // 'dev' logs the WHOLE message, links and tokens included, so it exists for a developer's machine and for tests only.
  if (provider === 'dev' && process.env.NODE_ENV === 'production') throw new Error("EMAIL_PROVIDER=dev logs message bodies (reset links) and is refused in production; use 'smtp'");
  if (provider === 'smtp' && !process.env.SMTP_URL) throw new Error('EMAIL_PROVIDER=smtp requires SMTP_URL');
  return {
    provider,
    smtpUrl: process.env.SMTP_URL || '',
    from: process.env.EMAIL_FROM || 'AI Career <no-reply@localhost>',
  };
}

function buildAiConfig() {
  const provider = process.env.AI_PROVIDER || 'stub';
  const embeddingProvider = process.env.EMBEDDING_PROVIDER || 'stub';

  const modelFor = (/** @type {string} */ name) =>
    name === provider && process.env.AI_MODEL ? process.env.AI_MODEL : /** @type {any} */ (DEFAULT_CHAT_MODELS)[name];
  const embeddingModelFor = (/** @type {string} */ name) =>
    name === embeddingProvider && process.env.EMBEDDING_MODEL ? process.env.EMBEDDING_MODEL : /** @type {any} */ (DEFAULT_EMBEDDING_MODELS)[name];
  const jsonModeFor = (/** @type {string} */ name) =>
    name === provider && process.env.AI_JSON_MODE ? process.env.AI_JSON_MODE : /** @type {any} */ (DEFAULT_JSON_MODES)[name] || 'none';

  return {
    // Completions: 'stub' | 'groq' | 'huggingface' | 'ollama'
    provider,
    model: modelFor(provider),
    modelFor,
    jsonModeFor,
    // Tried in order when AI_PROVIDER fails, e.g. AI_FALLBACK_PROVIDERS=huggingface,ollama
    fallbackProviders: (process.env.AI_FALLBACK_PROVIDERS || '').split(',').map((p) => p.trim()).filter(Boolean),
    // A provider's circuit breaker opens after this many consecutive outage
    // failures, and lets one trial request through again after the cooldown.
    // A request makes at most this many attempts at any one provider, counting the service's attempt and Node's replay of the chain
    // after a mid-call service failure (ADR 0013). An attempt is one visit to the provider, including its one JSON repair turn.
    maxAttemptsPerProvider: Number(process.env.AI_MAX_ATTEMPTS_PER_PROVIDER) || 2,
    breakerThreshold: Number(process.env.AI_BREAKER_THRESHOLD) || 5,
    breakerCooldownMs: Number(process.env.AI_BREAKER_COOLDOWN_MS) || 30000,
    pricing: parsePricing(process.env.AI_PRICING),
    maxTokens: Number(process.env.AI_MAX_TOKENS) || 4096,
    // Local Ollama on a laptop can take a while on the first (cold) call.
    timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 120000,

    groq: {
      apiKey: process.env.GROQ_API_KEY || '',
      baseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
    },
    huggingface: {
      token: process.env.HF_TOKEN || '',
      baseUrl: process.env.HF_BASE_URL || 'https://router.huggingface.co/v1',
      embeddingUrl: process.env.HF_EMBEDDING_URL || '',
    },
    ollama: {
      baseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    },
    // Embeddings: 'stub' | 'huggingface' | 'ollama' | 'aiservice'
    embeddingProvider,
    embeddingModel: embeddingModelFor(embeddingProvider),
    embeddingModelFor,
  };
}

// Every other file in the app imports `config` from here instead of reading
// `process.env` directly — one place to see every setting the app depends on,
// and one place to add a default/validation if a new var is introduced.
module.exports = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 4000,
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  // How long the API keeps serving after /ready flips to 503, so the load
  // balancer notices and stops routing before we close the listener.
  shutdownDrainMs: Number(process.env.SHUTDOWN_DRAIN_MS ?? 5000),

  // Reverse proxies in front of the app (see config/parsers.js). Set TRUST_PROXY=1
  // behind a hosting provider's load balancer, or every user shares one rate limit.
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),

  // Refresh-token cookie. Use COOKIE_SAMESITE=none when the web app and the API
  // are on different sites; the default suits a shared parent domain.
  // path: the refresh cookie is sent only to the auth routes, not to every API call.
  cookie: { path: process.env.COOKIE_PATH || '/api/v1/auth', sameSite: parseSameSite(process.env.COOKIE_SAMESITE, process.env.NODE_ENV || 'development') },

  // Rate limiting. 'redis' keeps the counters in Redis so the limit is shared by every API
  // instance; 'memory' counts per process. Under test the default is 'memory' (unit tests have
  // no Redis); integration tests build their own limiters on the real Redis store.
  rateLimit: { store: process.env.RATE_LIMIT_STORE || (process.env.NODE_ENV === 'test' ? 'memory' : 'redis') },

  // Retrieval (RAG-01). The MongoDB vector store loads at most this many candidate chunks per query
  // and flags the answer truncated beyond it (see docs/adr/0009).
  agents: {
    // Budgets for one agent run (AGT-01). Exceeding any ends the run cleanly with a typed reason.
    maxSteps: Number(process.env.AGENT_MAX_STEPS || 6), // model calls
    maxTotalTokens: Number(process.env.AGENT_MAX_TOTAL_TOKENS || 20000), // in + out, summed over the run
    maxWallMs: Number(process.env.AGENT_MAX_WALL_MS || 60000), // active time (an approval wait does not count)
    maxToolCallsPerStep: Number(process.env.AGENT_MAX_TOOL_CALLS_PER_STEP || 3),
    toolTimeoutMs: Number(process.env.AGENT_TOOL_TIMEOUT_MS || 10000),
    toolRetries: Number(process.env.AGENT_TOOL_RETRIES || 1), // extra attempts after a handler failure
    maxToolErrors: Number(process.env.AGENT_MAX_TOOL_ERRORS || 2), // failures before a tool is withdrawn for the run
    contextMaxTokens: Number(process.env.COACH_CONTEXT_MAX_TOKENS || 3000), // conversation history sent to the model (AI-01)
  },
  // The Python AI service (docs/adr/0013). Node stays the product API; a capability moves to the service only
  // when its flag is on, and always keeps its JavaScript path as the fallback while the service is down or slow.
  // Public demo (modules/demo). The password is read once here and never logged; the accounts it protects are seeded, synthetic ones.
  demo: { enabled: process.env.DEMO_MODE === 'true', password: process.env.DEMO_PASSWORD || '', resetHourUtc: Number(process.env.DEMO_RESET_HOUR_UTC || 3) },
  // Optional error reporting to a Sentry-compatible endpoint (lib/errorReporter.js). Empty (the default) sends nothing anywhere.
  errorReporting: { dsn: process.env.SENTRY_DSN || '', environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development' },
  aiService: {
    url: (process.env.AI_SERVICE_URL || '').replace(/\/+$/, ''), // empty: the service is not used at all
    secret: process.env.AI_SERVICE_SECRET || '', // shared HMAC secret (the service refuses calls without a valid signature)
    timeoutMs: Number(process.env.AI_SERVICE_TIMEOUT_MS || 2000),
    // The request deadline (C1): no single-shot call to the service (llm, parse, coach, embed, match, retrieval) is waited on longer
    // than this, whatever the caller asked for; the JavaScript path answers after it. agent.run keeps its own run budget.
    deadlineMs: Number(process.env.AI_SERVICE_DEADLINE_MS || 8000),
    embedTimeoutMs: Number(process.env.AI_SERVICE_EMBED_TIMEOUT_MS || 20000), // a CPU model embedding a batch is slower than a dot product
    maxPayloadBytes: Number(process.env.AI_SERVICE_MAX_PAYLOAD_BYTES || 4_000_000), // larger requests are served locally, never sent
    breakerThreshold: Number(process.env.AI_SERVICE_BREAKER_THRESHOLD || 3), // consecutive failures that open the breaker
    breakerCooldownMs: Number(process.env.AI_SERVICE_BREAKER_COOLDOWN_MS || 15000),
    // The key that signs the short-lived per-run tokens the service presents when it calls back into Node for an agent's read tools.
    // It never leaves Node. Empty: derived from AI_SERVICE_SECRET (so one secret is enough to start; a separate one is better).
    agentTokenSecret: process.env.AGENT_TOOL_TOKEN_SECRET || '',
    // One flag per capability, off by default: the strangler switch (see ADR 0013).
    // agent: the step loop of an agent whose prompt the service owns (the career coach); its read tools call back into Node, writes run in Node.
    // parse: resume text to structured data (injection defense, prompt, chain, grounding); coach: one career-coach model turn.
    // llm: chat completions through the provider chain (Groq, Hugging Face, Ollama) run by the service; a chain that reaches the stub is finished in Node.
    flags: { match: process.env.AI_SERVICE_MATCH === 'true', retrieval: process.env.AI_SERVICE_RETRIEVAL === 'true', llm: process.env.AI_SERVICE_LLM === 'true', parse: process.env.AI_SERVICE_PARSE === 'true', coach: process.env.AI_SERVICE_COACH === 'true', agent: process.env.AI_SERVICE_AGENT === 'true' },
  },
  retrieval: { maxCandidates: Number(process.env.VECTOR_SEARCH_MAX_CANDIDATES) || 5000 },

  // Outbound email. 'log' (default) sends nothing and logs a masked address; 'dev' also keeps and logs the whole message
  // locally (never in production); 'smtp' delivers via SMTP_URL.
  email: buildEmailConfig(),

  // Email-verification and password-reset tokens (AUTH-01): single-use, hashed at rest, expiring.
  accountTokens: {
    verifyTtlMs: Number(process.env.VERIFY_TOKEN_TTL_MS) || 24 * 60 * 60 * 1000,
    resetTtlMs: Number(process.env.RESET_TOKEN_TTL_MS) || 30 * 60 * 1000,
    // At most this many tokens per user and purpose in an hour; a further request is answered like any other and sends nothing.
    maxPerHour: Number(process.env.ACCOUNT_TOKEN_MAX_PER_HOUR) || 3,
    // The "forgot password" answer is never sent sooner than this, so a known and an unknown address take the same time.
    responseFloorMs: process.env.AUTH_TOKEN_RESPONSE_FLOOR_MS !== undefined ? Number(process.env.AUTH_TOKEN_RESPONSE_FLOOR_MS) : 250,
  },

  // Invitations to join an organization (ADR 0037): how long an invitation, and the signup link of one, stays usable.
  invites: { ttlMs: Number(process.env.INVITE_TTL_MS) || 7 * 24 * 60 * 60 * 1000 },

  // Bearer token required to read GET /metrics. In production the endpoint is
  // disabled entirely unless this is set.
  metricsToken: process.env.METRICS_TOKEN || '',

  mongoUri: process.env.MONGODB_URI,

  // How long an HTTP request waits to put a job on the queue before answering
  // 503 (OPS-01). Without a bound, a Redis outage leaves every request that
  // starts background work waiting forever.
  session: {
    // See modules/identity/sessionCache.js. 0 disables the cache (the default under test).
    cacheTtlMs: process.env.SESSION_CACHE_TTL_MS !== undefined ? Number(process.env.SESSION_CACHE_TTL_MS) : process.env.NODE_ENV === 'test' ? 0 : 10_000,
  },

  tenant: {
    // See modules/identity/membershipCache.js. 0 disables the cache (the default under test).
    cacheTtlMs: process.env.TENANT_CACHE_TTL_MS !== undefined ? Number(process.env.TENANT_CACHE_TTL_MS) : process.env.NODE_ENV === 'test' ? 0 : 10_000,
  },

  // Run the queue workers and the sweeper inside the API process (RUN_WORKER_IN_API=true) instead of a separate `node src/worker.js`.
  // For a host with no free background worker: the worker then sleeps and wakes with the API (docs/DEPLOYMENT.md). Off by default.
  runWorkerInApi: process.env.RUN_WORKER_IN_API === 'true',

  // The API also serves the built React app from FRONTEND_DIST_DIR (same origin; docs/DEPLOYMENT.md, single-service variant). Off by default.
  serveFrontendFromApi: process.env.SERVE_FRONTEND_FROM_API === 'true',
  frontendDistDir: process.env.FRONTEND_DIST_DIR || require('node:path').join(__dirname, '..', '..', 'public'),

  queue: {
    // Jobs a worker runs at once on each AI queue. 5 suits a dedicated worker; set 1 or 2 when the worker shares a small API container.
    aiConcurrency: Math.max(1, Number(process.env.AI_QUEUE_CONCURRENCY) || 5),
    enqueueTimeoutMs: Number(process.env.QUEUE_ENQUEUE_TIMEOUT_MS) || 3000,
    // The sweeper (queue/sweeper.js) re-adds AiJobs that are still 'queued' after
    // this long, checking every sweepIntervalMs.
    sweepIntervalMs: Number(process.env.QUEUE_SWEEP_INTERVAL_MS) || 60_000,
    sweepAgeMs: Number(process.env.QUEUE_SWEEP_AGE_MS) || 5 * 60_000,
    // How long a worker may hold an AiJob 'processing' before another delivery may
    // take it over (queue/runAiJob.js). Longer than any job should take.
    leaseMs: Number(process.env.AI_JOB_LEASE_MS) || 10 * 60_000,
    // A worker running a job renews that lease this often (a third of it by default), so only a worker that is really gone lets it run out.
    heartbeatMs: Number(process.env.AI_JOB_HEARTBEAT_MS) || Math.floor((Number(process.env.AI_JOB_LEASE_MS) || 10 * 60_000) / 3),
    // The longest a handler may run. Past it the job is stopped with a message that says so (queue/runAiJob.js); without it a handler that never
    // returns would keep its lease alive for ever. No measured job duration exists to choose it from: three leases, to be lowered per deployment.
    maxRunMs: Number(process.env.AI_JOB_MAX_RUN_MS) || 30 * 60_000,
    // How many times a job whose worker was lost is put back on the queue before it is stopped (failed_needs_review) so it cannot take workers
    // down forever.
    maxReclaims: Number(process.env.AI_JOB_MAX_RECLAIMS) || 3,
  },

  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    // Managed Redis (Upstash, ElastiCache, Render with TLS) usually requires an
    // encrypted connection. Local and private-network Redis does not.
    tls: process.env.REDIS_TLS === 'true',
  },

  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    accessTtl: process.env.JWT_ACCESS_TTL || '15m',
    refreshTtl: process.env.JWT_REFRESH_TTL || '30d',
  },

  ai: buildAiConfig(),
};

// Last, so the specific checks above keep their own messages; this one covers every variable's type, range, enum and
// production requirements in a single list (config/envSchema.js, R1).
assertValidEnv(process.env);

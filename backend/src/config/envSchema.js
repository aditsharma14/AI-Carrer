// One schema for every environment variable the backend reads (R1). env.js runs it at startup, so a bad deployment fails on
// boot with every problem listed at once, instead of misbehaving under traffic. test/envSchema.test.js scans src/ and fails if
// a process.env.X appears that is not declared here, so the schema cannot silently go stale.
//
// Rules, in short: types and ranges are checked whenever a value is set; "prod" variables must be set when NODE_ENV=production;
// secrets never have a literal default and are rejected in production when they look like a placeholder (change-me, example...).
// Messages name the variable and the rule, never the value.
const { productionSecretProblems } = require('./secrets');

const PLACEHOLDER = /change-?me|dev-?only|placeholder|example|your[-_]|todo|replace-?me|insecure|not-?a-?secret|^(secret|password|test|xxx+|\*+)$/i;
const MIN_OTHER_SECRET_LENGTH = 16;
const MIN_DEMO_PASSWORD_LENGTH = 12;

const int = (/** @type {string} */ name, min = 0, extra = {}) => ({ name, kind: 'int', min, ...extra });
const bool = (/** @type {string} */ name, extra = {}) => ({ name, kind: 'bool', ...extra });
const str = (/** @type {string} */ name, extra = {}) => ({ name, kind: 'string', ...extra });
const url = (/** @type {string} */ name, /** @type {string[]} */ protocols, extra = {}) => ({ name, kind: 'url', protocols, ...extra });
const oneOf = (/** @type {string} */ name, /** @type {string[]} */ values, extra = {}) => ({ name, kind: 'enum', values, ...extra });
const secret = (/** @type {string} */ name, extra = {}) => ({ name, kind: 'string', secret: true, ...extra });

const VARS = [
  oneOf('NODE_ENV', ['development', 'test', 'production']),
  int('PORT', 1, { max: 65535 }),
  str('CLIENT_ORIGIN', { prod: true }),
  int('SHUTDOWN_DRAIN_MS'),
  str('TRUST_PROXY'),
  oneOf('COOKIE_SAMESITE', ['lax', 'strict', 'none']),
  str('COOKIE_PATH'),
  oneOf('LOG_LEVEL', ['error', 'warn', 'info', 'debug']),
  str('FEATURE_FLAGS'),
  bool('RUN_WORKER_IN_API'),
  bool('MASK_PROTECTED_ATTRIBUTES'), // read through an injected env object (ai/privacy/maskAttributes.js), which the process.env scan cannot see
  bool('SERVE_FRONTEND_FROM_API'),
  str('FRONTEND_DIST_DIR'),
  str('MATCH_CALIBRATION_FILE'),

  url('MONGODB_URI', ['mongodb:', 'mongodb+srv:'], { required: true, urlInProductionOnly: true }),
  str('REDIS_HOST', { prod: true }),
  int('REDIS_PORT', 1, { max: 65535 }),
  secret('REDIS_PASSWORD'),
  bool('REDIS_TLS'),
  oneOf('RATE_LIMIT_STORE', ['memory', 'redis']),
  int('RATE_LIMIT_IP_MAX', 1),
  int('RATE_LIMIT_AUTH_MAX', 1),
  int('RATE_LIMIT_LOGIN_MAX', 1),
  int('RATE_LIMIT_SIGNUP_MAX', 1),
  int('RATE_LIMIT_SIGNUP_FAILED_MAX', 1),
  int('RATE_LIMIT_MALFORMED_MAX', 1),
  int('RATE_LIMIT_FORGOT_MAX', 1),
  int('RATE_LIMIT_LINK_MAX', 1),
  int('RATE_LIMIT_DEMO_MAX', 1),
  int('RATE_LIMIT_REFRESH_MAX', 1),
  int('RATE_LIMIT_REFRESH_IP_MAX', 1),
  int('RATE_LIMIT_ACCOUNT_MAX', 1),
  int('RATE_LIMIT_ACCOUNT_IP_MAX', 1),
  int('RATE_LIMIT_GENERAL_MAX', 1),
  int('RATE_LIMIT_AI_MAX', 1),
  int('ORG_AI_PER_MIN', 1),
  int('ORG_AI_MAX_INFLIGHT', 1),

  secret('JWT_ACCESS_SECRET', { required: true, jwt: true }),
  secret('JWT_REFRESH_SECRET', { required: true, jwt: true }),
  str('JWT_ACCESS_TTL', { pattern: /^\d+(ms|s|m|h|d)?$/ }),
  str('JWT_REFRESH_TTL', { pattern: /^\d+(ms|s|m|h|d)?$/ }),
  int('SESSION_CACHE_TTL_MS'),
  int('TENANT_CACHE_TTL_MS'),
  int('VERIFY_TOKEN_TTL_MS', 1),
  int('RESET_TOKEN_TTL_MS', 1),
  int('ACCOUNT_TOKEN_MAX_PER_HOUR', 1),
  int('INVITE_TTL_MS', 1),
  int('AUTH_TOKEN_RESPONSE_FLOOR_MS'),
  secret('METRICS_TOKEN'),
  str('SENTRY_ENVIRONMENT'),
  secret('SENTRY_DSN', { url: ['https:', 'http:'] }), // optional Sentry-compatible error reporting; empty = off (lib/errorReporter.js)

  oneOf('EMAIL_PROVIDER', ['log', 'smtp', 'dev']),
  str('EMAIL_FROM'),
  secret('SMTP_URL', { url: ['smtp:', 'smtps:'] }),

  oneOf('AI_PROVIDER', ['stub', 'groq', 'huggingface', 'ollama']),
  oneOf('EMBEDDING_PROVIDER', ['stub', 'huggingface', 'ollama', 'aiservice']),
  str('AI_FALLBACK_PROVIDERS'),
  str('AI_MODEL'),
  str('EMBEDDING_MODEL'),
  oneOf('AI_JSON_MODE', ['json_object', 'none']),
  int('AI_MAX_TOKENS', 1),
  int('AI_TIMEOUT_MS', 1),
  int('PASSWORD_HASH_RESERVED', 0), // of those places, how many only a device that has signed in to the account before may use (default 8)
  int('PASSWORD_HASH_QUEUE', 0), // how many may wait for a hash slot before the next is refused with 503 (default 24)
  int('PASSWORD_HASH_CONCURRENCY', 1), // how many password hashes run at once (default 3); the rest wait in line
  int('AI_MAX_ATTEMPTS_PER_PROVIDER', 1),
  int('AI_BREAKER_THRESHOLD', 1),
  int('AI_BREAKER_COOLDOWN_MS', 1),
  { name: 'AI_PRICING', kind: 'json' },
  int('AI_QUEUE_CONCURRENCY', 1),
  int('AI_JOB_LEASE_MS', 1),
  int('AI_JOB_HEARTBEAT_MS', 1),
  int('AI_JOB_MAX_RUN_MS', 1),
  int('AI_JOB_MAX_RECLAIMS', 1),
  int('QUEUE_ENQUEUE_TIMEOUT_MS', 1),
  int('QUEUE_SWEEP_INTERVAL_MS', 1),
  int('QUEUE_SWEEP_AGE_MS', 1),
  int('VECTOR_SEARCH_MAX_CANDIDATES', 1),
  int('COACH_CONTEXT_MAX_TOKENS', 1),
  secret('GROQ_API_KEY'),
  url('GROQ_BASE_URL', ['http:', 'https:']),
  secret('HF_TOKEN'),
  url('HF_BASE_URL', ['http:', 'https:']),
  url('HF_EMBEDDING_URL', ['http:', 'https:']),
  url('OLLAMA_BASE_URL', ['http:', 'https:']),

  url('AI_SERVICE_URL', ['http:', 'https:']),
  secret('AI_SERVICE_SECRET'),
  secret('AGENT_TOOL_TOKEN_SECRET'),
  int('AI_SERVICE_TIMEOUT_MS', 1),
  int('AI_SERVICE_EMBED_TIMEOUT_MS', 1),
  int('AI_SERVICE_DEADLINE_MS', 1),
  int('AI_SERVICE_MAX_PAYLOAD_BYTES', 1),
  int('AI_SERVICE_BREAKER_THRESHOLD', 1),
  int('AI_SERVICE_BREAKER_COOLDOWN_MS', 1),
  bool('AI_SERVICE_MATCH'),
  bool('AI_SERVICE_RETRIEVAL'),
  bool('AI_SERVICE_LLM'),
  bool('AI_SERVICE_PARSE'),
  bool('AI_SERVICE_COACH'),
  bool('AI_SERVICE_AGENT'),
  int('AGENT_MAX_STEPS', 1),
  int('AGENT_MAX_TOTAL_TOKENS', 1),
  int('AGENT_MAX_WALL_MS', 1),
  int('AGENT_MAX_TOOL_CALLS_PER_STEP', 1),
  int('AGENT_MAX_TOOL_ERRORS', 1),
  int('AGENT_TOOL_TIMEOUT_MS', 1),
  int('AGENT_TOOL_RETRIES', 0),

  // Public demo (modules/demo): seeded accounts, refused destructive actions, one-click sign-in. Off unless asked for.
  bool('DEMO_MODE'),
  secret('DEMO_PASSWORD'),
  int('DEMO_RESET_HOUR_UTC', 0, { max: 23 }),
];

const isSet = (/** @type {string | undefined} */ value) => value !== undefined && value !== '';

/**
 * @param {{ name: any; kind?: any; min?: any; max?: any; values?: any; url?: any; protocols?: any; pattern?: any; }} spec
 * @param {string | URL} value
 * @param {string[]} problems
 */
function checkValue(spec, value, problems) {
  const { name } = spec;
  if (spec.kind === 'int') {
    if (!/^-?\d+$/.test(/** @type {any} */ (value))) return problems.push(`${name} must be an integer`);
    const n = Number(value);
    if (n < spec.min) problems.push(`${name} must be at least ${spec.min}`);
    if (spec.max !== undefined && n > spec.max) problems.push(`${name} must be at most ${spec.max}`);
  } else if (spec.kind === 'bool') {
    if (value !== 'true' && value !== 'false') problems.push(`${name} must be 'true' or 'false'`);
  } else if (spec.kind === 'enum') {
    if (!spec.values.includes(value)) problems.push(`${name} must be one of: ${spec.values.join(', ')}`);
  } else if (spec.kind === 'json') {
    try { JSON.parse(/** @type {any} */ (value)); } catch { problems.push(`${name} must be valid JSON`); }
  } else if (spec.kind === 'url' || spec.url) {
    try {
      // A replica-set URI lists several hosts (mongodb://a:27017,b:27017/db), which the WHATWG URL parser rejects: check the scheme only.
      const parsed = spec.name === 'MONGODB_URI' ? { protocol: `${/** @type {any} */ (value).split('//')[0]}`, host: /** @type {any} */ (value).split('//')[1] } : new URL(value);
      if (!parsed.host) throw new Error('no host');
      if (!(spec.protocols || spec.url).includes(parsed.protocol)) problems.push(`${name} must use ${(spec.protocols || spec.url).join(' or ')}`);
    } catch { problems.push(`${name} must be a URL`); }
  }
  if (spec.pattern && !spec.pattern.test(value)) problems.push(`${name} has an invalid format`);
}

// A job's lease must be at least three heartbeats long (queue/runAiJob.js renews it every AI_JOB_HEARTBEAT_MS): with a heartbeat as long as the
// lease, the lease runs out between two beats and the sweeper takes the job from a worker that is alive. Unset, the lease is ten minutes and the
// heartbeat a third of whatever the lease is (config/env.js), so only a heartbeat that is set can be wrong.
const DEFAULT_LEASE_MS = 10 * 60_000;
/**
 * @param {(name: string) => string | undefined} get
 * @returns {string[]}
 */
function heartbeatProblems(get) {
  const beat = get('AI_JOB_HEARTBEAT_MS');
  const leaseText = get('AI_JOB_LEASE_MS');
  if (beat === undefined || !/^\d+$/.test(beat)) return []; // not set, or already reported as not an integer
  if (leaseText !== undefined && !/^\d+$/.test(leaseText)) return [];
  const lease = leaseText === undefined ? DEFAULT_LEASE_MS : Number(leaseText);
  if (Number(beat) * 3 <= lease) return [];
  return [`AI_JOB_HEARTBEAT_MS (${beat}) must be at most a third of AI_JOB_LEASE_MS (${lease}): a lease shorter than three heartbeats runs out between two beats, and a live worker's job is taken from it`];
}

// A job may run longer than its lease (the heartbeat renews it), but there is a limit (queue/runAiJob.js, AI_JOB_MAX_RUN_MS). A limit that is
// not longer than the lease would stop jobs that the lease still lets run. Unset, it is thirty minutes (config/env.js).
/**
 * @param {(name: string) => string | undefined} get
 * @returns {string[]}
 */
function maxRunProblems(get) {
  const maxRun = get('AI_JOB_MAX_RUN_MS');
  const leaseText = get('AI_JOB_LEASE_MS');
  if (maxRun === undefined || !/^\d+$/.test(maxRun)) return []; // not set, or already reported as not an integer
  if (leaseText !== undefined && !/^\d+$/.test(leaseText)) return [];
  const lease = leaseText === undefined ? DEFAULT_LEASE_MS : Number(leaseText);
  if (Number(maxRun) > lease) return [];
  return [`AI_JOB_MAX_RUN_MS (${maxRun}) must be longer than AI_JOB_LEASE_MS (${lease}): a job is allowed to run past its lease while its worker renews it, and the limit is how long past`];
}

// Returns every problem found (an empty list means the configuration is acceptable).
function validateEnv(source = process.env) {
  /**
   * @type {string[]}
   */
  const problems = [];
  const production = (source.NODE_ENV || 'development') === 'production';
  const get = (/** @type {string} */ name) => (isSet(source[name]) ? source[name] : undefined);

  for (const spec of VARS) {
    const value = get(spec.name);
    if (value === undefined) {
      if (/** @type {any} */ (spec).required) problems.push(`${spec.name} is required`);
      else if (/** @type {any} */ (spec).prod && production) {
        const skip = spec.name === 'REDIS_HOST' && source.RATE_LIMIT_STORE === 'memory';
        if (!skip) problems.push(`${spec.name} is required in production`);
      }
      continue;
    }
    // Scripts and tests run with placeholder URIs; the URL shape is enforced where it matters, in production.
    if (!(/** @type {any} */ (spec).urlInProductionOnly && !production)) checkValue(spec, value, problems);
    if (production && /** @type {any} */ (spec).secret && !/** @type {any} */ (spec).jwt && (PLACEHOLDER.test(value) || (spec.name !== 'REDIS_PASSWORD' && spec.name !== 'SMTP_URL' && value.length < MIN_OTHER_SECRET_LENGTH))) {
      problems.push(`${spec.name} looks like a placeholder or is shorter than ${MIN_OTHER_SECRET_LENGTH} characters`);
    }
  }

  if (production) {
    // JWT strength rules live in secrets.js (length, placeholder, access != refresh) so they stay in one place.
    problems.push(...productionSecretProblems({ accessSecret: get('JWT_ACCESS_SECRET'), refreshSecret: get('JWT_REFRESH_SECRET') }).filter((p) => !problems.includes(p)));
    if (get('AI_SERVICE_URL') && !get('AI_SERVICE_SECRET')) problems.push('AI_SERVICE_SECRET is required in production when AI_SERVICE_URL is set (the service refuses unsigned calls)');
    const providers = [get('AI_PROVIDER') || 'stub', ...(get('AI_FALLBACK_PROVIDERS') || '').split(',').map((p) => p.trim()).filter(Boolean)];
    if (providers.includes('groq') && !get('GROQ_API_KEY')) problems.push('GROQ_API_KEY is required in production when groq is the provider or a fallback');
    if ((providers.includes('huggingface') || get('EMBEDDING_PROVIDER') === 'huggingface') && !get('HF_TOKEN')) problems.push('HF_TOKEN is required in production when huggingface is used');
    if (get('EMAIL_PROVIDER') === 'smtp' && !get('SMTP_URL')) problems.push('SMTP_URL is required when EMAIL_PROVIDER=smtp');
  }
  if (get('AI_SERVICE_URL') && get('AI_SERVICE_AGENT') === 'true' && !get('AI_SERVICE_SECRET') && !get('AGENT_TOOL_TOKEN_SECRET') && production) {
    problems.push('AGENT_TOOL_TOKEN_SECRET or AI_SERVICE_SECRET is required for agent run tokens');
  }
  // A demo signs people in without a password prompt and seeds accounts, so it must not start without its own strong password.
  if (get('DEMO_MODE') === 'true') {
    const password = get('DEMO_PASSWORD');
    if (!password) problems.push('DEMO_PASSWORD is required when DEMO_MODE=true');
    else if (password.length < MIN_DEMO_PASSWORD_LENGTH) problems.push(`DEMO_PASSWORD must be at least ${MIN_DEMO_PASSWORD_LENGTH} characters`);
  }
  problems.push(...heartbeatProblems(get), ...maxRunProblems(get));
  return [...new Set(problems)];
}

function assertValidEnv(source = process.env) {
  const problems = validateEnv(source);
  if (problems.length) {
    throw new Error(`Invalid configuration, refusing to start:\n${problems.map((p) => `  - ${p}`).join('\n')}\nSee backend/.env.example for every variable.`);
  }
}

module.exports = { VARS, validateEnv, assertValidEnv };

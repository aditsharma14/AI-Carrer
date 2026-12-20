const { errorMessage } = require('../lib/errorMessage');
const { Queue } = require('bullmq');
const { queueConnection } = require('./connection');
const env = require('../config/env');
const ApiError = require('../lib/ApiError');
const logger = require('../config/logger');
const aiJobRepository = require('../modules/aiJobs/aiJob.repository');
const { withVersion } = require('./payload');
const { attemptsFor } = require('./retryBudgets');
const { claim: claimQueueOrg, release: releaseQueueOrg } = require('../lib/orgQueueFairness');

// One queue per job type (not one generic queue dispatched by a `type`
// field) — see docs/ARCHITECTURE.md §9.2. Separate queues mean separate
// concurrency limits: AI-heavy queues stay capped low to respect LLM
// provider rate limits and control cost; a future notifications/email queue
// can run at much higher concurrency without that decision touching this file.
const QUEUE_NAMES = {
  RESUME_PARSE: 'resume-parse',
  ATS_SCORE: 'ats-score',
  JOB_MATCHING: 'job-matching',
  CANDIDATE_RANKING: 'candidate-ranking',
  INTERVIEW_GENERATION: 'interview-generation',
  // Not AI jobs — no LLM call, no AiJob polling record. Queued anyway
  // because the work itself is the kind that shouldn't block an HTTP
  // request: analytics aggregation can mean scanning an org's whole
  // Application history, and a notification/email send is an external I/O
  // call with its own latency and failure modes.
  ANALYTICS_AGGREGATION: 'analytics-aggregation',
  NOTIFICATION: 'notification',
  EMAIL: 'email',
  // Embedding jobs (RAG-01): AI jobs whose work is one embedding call per owner.
  EMBED_RESUME_VERSION: 'embed-resume-version',
  EMBED_JOB: 'embed-job',
};

// 3 attempts, exponential backoff: past 3 tries, an LLM provider failure is
// treated as non-transient (rate limit exhaustion, bad prompt) rather than
// retried forever — the job lands in 'failed_needs_review' instead.
const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { age: 3600 }, // BullMQ job itself is disposable after an hour —
  removeOnFail: { age: 86400 }, // the AiJob Mongo document is the durable record.
};

/**
 * @param {string} name
 */
function makeQueue(name) {
  return new Queue(name, { connection: queueConnection, defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, attempts: attemptsFor(name) } });
}

const queues = {
  [QUEUE_NAMES.RESUME_PARSE]: makeQueue(QUEUE_NAMES.RESUME_PARSE),
  [QUEUE_NAMES.ATS_SCORE]: makeQueue(QUEUE_NAMES.ATS_SCORE),
  [QUEUE_NAMES.JOB_MATCHING]: makeQueue(QUEUE_NAMES.JOB_MATCHING),
  [QUEUE_NAMES.CANDIDATE_RANKING]: makeQueue(QUEUE_NAMES.CANDIDATE_RANKING),
  [QUEUE_NAMES.INTERVIEW_GENERATION]: makeQueue(QUEUE_NAMES.INTERVIEW_GENERATION),
  [QUEUE_NAMES.ANALYTICS_AGGREGATION]: makeQueue(QUEUE_NAMES.ANALYTICS_AGGREGATION),
  [QUEUE_NAMES.NOTIFICATION]: makeQueue(QUEUE_NAMES.NOTIFICATION),
  [QUEUE_NAMES.EMAIL]: makeQueue(QUEUE_NAMES.EMAIL),
  [QUEUE_NAMES.EMBED_RESUME_VERSION]: makeQueue(QUEUE_NAMES.EMBED_RESUME_VERSION),
  [QUEUE_NAMES.EMBED_JOB]: makeQueue(QUEUE_NAMES.EMBED_JOB),
};

// Which queue and job name each AiJob type runs on. The sweeper needs this to put
// a stranded AiJob back on the right queue; enqueueAiJob's callers pass the same
// values (a test checks they agree).
const AI_JOB_ROUTES = {
  'resume-parse': { queueName: QUEUE_NAMES.RESUME_PARSE, jobName: 'parse' },
  'ats-score': { queueName: QUEUE_NAMES.ATS_SCORE, jobName: 'score' },
  'job-matching': { queueName: QUEUE_NAMES.JOB_MATCHING, jobName: 'match-job' },
  'candidate-ranking': { queueName: QUEUE_NAMES.CANDIDATE_RANKING, jobName: 'rank-candidates' },
  'interview-generation': { queueName: QUEUE_NAMES.INTERVIEW_GENERATION, jobName: 'generate' },
  'embed-resume-version': { queueName: QUEUE_NAMES.EMBED_RESUME_VERSION, jobName: 'embed' },
  'embed-job': { queueName: QUEUE_NAMES.EMBED_JOB, jobName: 'embed' },
};

// The BullMQ job id for an AiJob. BullMQ ignores an add whose id already exists,
// so enqueueing the same AiJob twice (a retry, or the sweeper) runs it once. The
// prefix matters: BullMQ rejects ids that look like integers, and an ObjectId
// made only of digits does.
const bullJobId = (/** @type {import("mongoose").Types.ObjectId} */ aiJobId) => `ai-${aiJobId}`;

const QUEUE_UNAVAILABLE = 'Background processing is temporarily unavailable. Please try again shortly.';

// Every producer goes through here so a Redis outage becomes a fast 503 instead
// of a request that never answers (OPS-01).
//   1. Not connected: fail at once. ioredis would otherwise park the command in
//      an offline queue, where it could still run when Redis comes back, after
//      the caller has already been told the job failed.
//   2. Connected but stalled: stop waiting after enqueueTimeoutMs. A command
//      that has already been sent may still complete; that window is small and
//      the job would then simply run once (the AiJob is marked failed, and the
//      worker's own checks decide what a late job does; see milestone M1.4b).
//   3. Any other Redis error: 503 too, logged with the cause.
/**
 * @param {string | number} queueName
 * @param {string} jobName
 * @param {{ v: number; aiJobId?: string; orgId?: any; }} data
 * @param {import("bullmq").JobsOptions | undefined} opts
 */
async function addBounded(queueName, jobName, data, opts) {
  if (queueConnection.status !== 'ready') throw ApiError.serviceUnavailable(QUEUE_UNAVAILABLE);

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(ApiError.serviceUnavailable(QUEUE_UNAVAILABLE)), env.queue.enqueueTimeoutMs);
  });
  try {
    await Promise.race([queues[queueName].add(jobName, data, opts), timeout]);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    logger.error('enqueue failed', { queue: queueName, error: errorMessage(err) });
    throw ApiError.serviceUnavailable(QUEUE_UNAVAILABLE);
  } finally {
    clearTimeout(timer);
  }
}

// The ONE function every module service calls to start async AI work. It
// does two things every async AI feature needs, in the right order:
//   1. creates the AiJob document the client will poll (status: 'queued')
//   2. adds the real job to BullMQ, carrying that document's id so the
//      worker knows which AiJob record to update when it finishes
// Without this helper, five module services would each hand-roll this same
// two-step dance slightly differently.
/**
 * @param {{ orgId: any, type: any, queueName: any, jobName: any, createdBy: any, payload: any }} param0
 */
async function enqueueAiJob({ orgId, type, queueName, jobName, createdBy, payload }) {
  const reserved = await claimQueueOrg({
    orgId: String(orgId),
    perMinute: process.env.ORG_AI_PER_MIN,
    maxInFlight: process.env.ORG_AI_MAX_INFLIGHT,
  });
  // The stored payload (what the sweeper re-adds from) and the queued data carry the
  // payload version, so an API and a worker deployed out of step can tell.
  const versioned = withVersion(payload);
  const aiJob = await aiJobRepository.create({ orgId, type, createdBy, payload: versioned });

  try {
    const opts = { jobId: bullJobId(aiJob._id) };
    if (reserved.priority !== undefined) /** @type {any} */ (opts).priority = reserved.priority;
    await addBounded(queueName, jobName, { aiJobId: String(aiJob._id), orgId, ...versioned }, opts);
  } catch (err) {
    await releaseQueueOrg({ orgId: String(orgId) });
    // The AiJob row already exists as 'queued'. Leaving it so would make the client
    // poll a job that will never run, so record the failure before answering 503.
    // (Rows stranded some other way, such as a crash between the two writes, are
    // re-enqueued by the sweeper: queue/sweeper.js.)
    await aiJobRepository
      .markFailed(orgId, aiJob._id, 'Could not start background processing')
      .catch((markErr) => logger.error('enqueue failed and the AiJob could not be marked', { aiJobId: String(aiJob._id), error: markErr.message }));
    throw err;
  }

  return { jobId: String(aiJob._id), status: 'queued' };
}

// For the non-AI queues above — no AiJob document, nothing for a client to
// poll, just "do this work in the background." Plain BullMQ add, no
// aiJobRepository involved.
// `opts` are BullMQ job options (for example removeOnComplete, for a payload that holds a secret).
/**
 * @param {any} queueName
 * @param {any} jobName
 * @param {Record<string, any>} data
 * @param {any} [opts]
 */
async function enqueueJob(queueName, jobName, data, opts) {
  await addBounded(queueName, jobName, withVersion(data), opts);
}

module.exports = { QUEUE_NAMES, AI_JOB_ROUTES, queues, enqueueAiJob, enqueueJob, addBounded, bullJobId };

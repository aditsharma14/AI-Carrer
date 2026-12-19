const { Worker } = require('bullmq');
const { createConnection } = require('../../config/redis');
const { QUEUE_NAMES } = require('../queues');
const logger = require('../../config/logger');

const processResumeParseJob = require('../processors/resumeParse.processor');
const processAtsScoreJob = require('../processors/atsScore.processor');
const processJobMatchingJob = require('../processors/jobMatching.processor');
const processCandidateRankingJob = require('../processors/candidateRanking.processor');
const processInterviewGenerationJob = require('../processors/interviewGeneration.processor');
const processEmbedResumeVersionJob = require('../processors/embedResumeVersion.processor');
const processEmbedJobJob = require('../processors/embedJob.processor');
const { release: releaseQueueOrg } = require('../../lib/orgQueueFairness');

// A dedicated connection for workers, separate from queueConnection (used
// only by producers' .add() calls) — see queue/connection.js's comment.
// A worker blocks waiting for jobs; sharing that connection with producers
// could let a busy worker stall something trying to enqueue new work.
const workerConnection = createConnection();

// Capped concurrency on every AI queue, not Node's default — each job here
// makes a billed LLM call (or several), so concurrency is a cost/rate-limit
// control, not just a performance knob (see docs/ARCHITECTURE.md §9.2).
const AI_CONCURRENCY = require('../../config/env').queue.aiConcurrency; // 5 by default; AI_QUEUE_CONCURRENCY lowers it for a shared container

/**
 * @param {Worker<any, any, string>} worker
 * @param {string} queueName
 */
function attachLogging(worker, queueName) {
  worker.on('completed', (/** @type {{ id: any; }} */ job) => logger.info('worker.completed', { queue: queueName, jobId: job.id }));
  worker.on('failed', (/** @type {{ id: any; }} */ job, /** @type {{ message: any; }} */ err) => logger.error('worker.failed', { queue: queueName, jobId: job?.id, error: err.message }));
}

function startAiWorkers() {
  const fairProcessor = (/** @type {{ (job: { data: { orgId: any; aiJobId: any; }; }): any; (job: { data: { orgId: any; aiJobId: any; }; }): any; (job: { data: { orgId: any; aiJobId: any; }; }): any; (job: { data: { orgId: any; aiJobId: any; }; }): any; (job: { data: { orgId: any; aiJobId: any; }; }): any; (job: { data: { orgId: any; aiJobId: any; }; }): any; (job: { data: { orgId: any; aiJobId: any; }; }): any; (arg0: any): any; }} */ processor) => async (/** @type {{ data: { orgId: any; }; }} */ job) => {
    try {
      return await processor(job);
    } finally {
      await releaseQueueOrg({ orgId: String(job.data?.orgId || '') });
    }
  };
  const workers = [
    new Worker(QUEUE_NAMES.RESUME_PARSE, fairProcessor(processResumeParseJob), { connection: workerConnection, concurrency: AI_CONCURRENCY }),
    new Worker(QUEUE_NAMES.ATS_SCORE, fairProcessor(processAtsScoreJob), { connection: workerConnection, concurrency: AI_CONCURRENCY }),
    new Worker(QUEUE_NAMES.JOB_MATCHING, fairProcessor(processJobMatchingJob), { connection: workerConnection, concurrency: AI_CONCURRENCY }),
    new Worker(QUEUE_NAMES.CANDIDATE_RANKING, fairProcessor(processCandidateRankingJob), { connection: workerConnection, concurrency: AI_CONCURRENCY }),
    new Worker(QUEUE_NAMES.INTERVIEW_GENERATION, fairProcessor(processInterviewGenerationJob), { connection: workerConnection, concurrency: AI_CONCURRENCY }),
    new Worker(QUEUE_NAMES.EMBED_RESUME_VERSION, fairProcessor(processEmbedResumeVersionJob), { connection: workerConnection, concurrency: AI_CONCURRENCY }),
    new Worker(QUEUE_NAMES.EMBED_JOB, fairProcessor(processEmbedJobJob), { connection: workerConnection, concurrency: AI_CONCURRENCY }),
  ];

  workers.forEach((worker) => attachLogging(worker, worker.name));
  return workers;
}

module.exports = { startAiWorkers };

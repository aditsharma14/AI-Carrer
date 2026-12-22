const { errorMessage } = require('../lib/errorMessage');
const logger = require('../config/logger');

// The cleanup a job type runs when a job ENDS in failure (the onFinalFailure given to runAiJob: the resume-parse job marks the Resume failed and
// deletes its uploaded file). A job can end in two places: in runAiJob, on its last attempt, and in the sweeper, when a job was lost too often
// and is stopped (aiJobRepository.failExhausted). Both must run the same cleanup, so runAiJob registers it here by queue name and the
// sweeper looks it up. Whoever recorded the failure (the compare-and-set that moved the row to failed_needs_review) runs it, so it runs once.
/** @type {Map<string, (data: any, err: Error) => any>} */
const handlers = new Map();

/**
 * @param {string} queueName
 * @param {(data: any, err: Error) => any} handler
 */
function registerFinalFailure(queueName, handler) {
  handlers.set(queueName, handler);
}

// The sweeper can run in a process that has not loaded every processor yet (a test, a script), so the processors are loaded on first use.
// Loading a processor module has no side effect beyond registering its handler.
const PROCESSORS = [
  './processors/resumeParse.processor',
  './processors/atsScore.processor',
  './processors/jobMatching.processor',
  './processors/candidateRanking.processor',
  './processors/interviewGeneration.processor',
  './processors/embedResumeVersion.processor',
  './processors/embedJob.processor',
];
let loaded = false;
function loadProcessors() {
  if (loaded) return;
  loaded = true;
  for (const file of PROCESSORS) require(file);
}

// Runs the cleanup of `queueName` for a job the caller has just recorded as failed. Never throws: a cleanup that fails is logged, and the
// job stays failed (the file's own TTL is the backstop for a deleted-late upload).
/**
 * @param {string} queueName
 * @param {any} data the job's data: { aiJobId, orgId, ...payload }
 * @param {Error} err
 */
async function runFinalFailure(queueName, data, err) {
  loadProcessors();
  const handler = handlers.get(queueName);
  if (!handler) return;
  try {
    await handler(data, err);
  } catch (cleanupErr) {
    logger.error('ai job cleanup after a final failure failed', { queue: queueName, aiJobId: data?.aiJobId, error: errorMessage(cleanupErr) });
  }
}

module.exports = { registerFinalFailure, runFinalFailure };

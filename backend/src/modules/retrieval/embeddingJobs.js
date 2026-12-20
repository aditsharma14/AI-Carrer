const { errorMessage } = require('../../lib/errorMessage');
const logger = require('../../config/logger');
const { enqueueAiJob, QUEUE_NAMES } = require('../../queue/queues');
const vectorStore = require('./vectorStore.instance');

// Asks for a resume version's or a job's embeddings to be created in the background (RAG-01).
// Embedding is never on the request path, and never allowed to fail the operation that
// asked for it: if the queue is unavailable the error is logged, and the backfill
// (scripts/backfill-embeddings.js) picks the owner up later.
/**
 * @param {any} orgId
 * @param {any} resumeVersionId
 * @param {any} createdBy
 */
async function requestResumeVersionEmbedding(orgId, resumeVersionId, createdBy) {
  try {
    await enqueueAiJob({
      orgId,
      type: 'embed-resume-version',
      queueName: QUEUE_NAMES.EMBED_RESUME_VERSION,
      jobName: 'embed',
      createdBy,
      payload: { resumeVersionId: String(resumeVersionId) },
    });
  } catch (err) {
    logger.warn('could not queue the resume embedding (the backfill will cover it)', { resumeVersionId: String(resumeVersionId), error: errorMessage(err) });
  }
}

/**
 * @param {any} orgId
 * @param {any} jobId
 * @param {any} createdBy
 */
async function requestJobEmbedding(orgId, jobId, createdBy) {
  try {
    await enqueueAiJob({
      orgId,
      type: 'embed-job',
      queueName: QUEUE_NAMES.EMBED_JOB,
      jobName: 'embed',
      createdBy,
      payload: { jobId: String(jobId) },
    });
  } catch (err) {
    logger.warn('could not queue the job embedding (the backfill will cover it)', { jobId: String(jobId), error: errorMessage(err) });
  }
}

// Removes the vectors of owners that no longer exist.
/**
 * @param {any} orgId
 * @param {any} ownerType
 * @param {any} ownerIds
 */
async function deleteOwnerVectors(orgId, ownerType, ownerIds) {
  for (const ownerId of ownerIds) {
    try {
      await vectorStore.deleteByOwner({ orgId, ownerType, ownerId });
    } catch (err) {
      logger.warn('could not delete the vectors of a deleted owner', { ownerType, ownerId: String(ownerId), error: errorMessage(err) });
    }
  }
}

module.exports = { requestResumeVersionEmbedding, requestJobEmbedding, deleteOwnerVectors };

const jobRepository = require('../../modules/jobs/job.repository');
const { chunkJob } = require('../../ai/rag/chunking');
const { embedOwner } = require('../../modules/retrieval/embedOwner');
const { runAiJob } = require('../runAiJob');
const { QUEUE_NAMES } = require('../queues');

// Embeds a job posting's chunks when it is created or edited (RAG-01). The job is read at
// run time, so the vectors always follow its CURRENT text; chunks of an older text are pruned.
/**
 * @param {{ orgId: any, jobId: any }} param0
 */
module.exports = runAiJob(QUEUE_NAMES.EMBED_JOB, async ({ orgId, jobId }) => {
  const job = await jobRepository.findByIdScoped(orgId, jobId);
  if (!job) return { skipped: 'the job no longer exists' };
  return embedOwner({ orgId, ownerType: 'job', ownerId: job._id, chunks: chunkJob(/** @type {any} */ (job)) });
});

const resumeRepository = require('../../modules/resumes/resume.repository');
const { chunkResumeVersion } = require('../../ai/rag/chunking');
const { embedOwner } = require('../../modules/retrieval/embedOwner');
const { runAiJob } = require('../runAiJob');
const { QUEUE_NAMES } = require('../queues');

// Embeds a resume version's chunks once it exists (RAG-01). A version is never edited (an
// edit writes a NEW version, which gets its own embeddings), so a missing version means it
// was deleted with its resume: there is nothing to embed and the job is simply done.
/**
 * @param {{ orgId: any, resumeVersionId: any }} param0
 */
module.exports = runAiJob(QUEUE_NAMES.EMBED_RESUME_VERSION, async ({ orgId, resumeVersionId }) => {
  const version = await resumeRepository.findVersionByIdScoped(orgId, resumeVersionId);
  if (!version) return { skipped: 'the resume version no longer exists' };
  return embedOwner({ orgId, ownerType: 'resumeVersion', ownerId: version._id, chunks: chunkResumeVersion(version) });
});

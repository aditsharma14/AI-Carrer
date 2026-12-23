const { errorMessage } = require('../../lib/errorMessage');
const { UnrecoverableError } = require('bullmq');
const resumeRepository = require('../../modules/resumes/resume.repository');
const uploadedFileRepository = require('../../modules/resumes/uploadedFile.repository');
const logger = require('../../config/logger');
const resumeParserService = require('../../ai/services/resumeParser.service');
const notificationService = require('../../modules/notifications/notification.service');
const embeddingJobs = require('../../modules/retrieval/embeddingJobs');
const { runAiJob } = require('../runAiJob');
const { QUEUE_NAMES } = require('../queues');

// The other half of resume.service.js's requestUpload(): the part that does the
// work, on a worker process instead of an HTTP request. The lifecycle (claim, retry,
// failure) is in runAiJob; this is only the parse.
//
// The job carries a file id, not the file (DATA-01). The file is read here, parsed,
// and deleted once the result is recorded (onDone; roadmap decision D3: uploaded files are not
// kept after parsing). If the job finally fails the file is deleted too; a file whose
// job never runs is removed by its 24 h TTL.
//
// Jobs queued before this change carry the file itself as `fileBuffer` (base64); they
// are still parsed, with a warning, so a deploy does not strand them.
//
// Safe to run again after a partial success. The version is keyed by the AiJob id
// (a unique index on resumeId + sourceAiJobId), so a retry finds the version the
// failed attempt already saved instead of parsing again and saving a second one.
/**
 * @param {{ aiJobId: any, orgId: any, fileId: any, fileBuffer: any, mimetype: any }} param0
 */
async function loadFile({ aiJobId, orgId, fileId, fileBuffer, mimetype }) {
  if (fileId) {
    const file = await uploadedFileRepository.findByIdScoped(orgId, fileId);
    // Retrying cannot bring an expired or deleted file back.
    if (!file) throw new UnrecoverableError('The uploaded file is no longer available (files expire after 24 hours). Upload the resume again.');
    return { buffer: file.data, type: mimetype || file.mimetype };
  }
  if (fileBuffer) {
    logger.warn('resume-parse job carries the file in its payload (queued before file references); parsing it as before', { aiJobId });
    return { buffer: Buffer.from(fileBuffer, 'base64'), type: mimetype };
  }
  throw new UnrecoverableError('The job has neither a file id nor a file');
}

// Failing to delete must never fail a parse that worked: the TTL removes it anyway.
/**
 * @param {any} orgId
 * @param {any} fileId
 */
async function deleteFile(orgId, fileId) {
  if (!fileId) return;
  try {
    await uploadedFileRepository.deleteById(orgId, fileId);
  } catch (err) {
    logger.error('could not delete the uploaded file after parsing (its TTL will remove it)', { fileId, error: errorMessage(err) });
  }
}

module.exports = runAiJob(
  QUEUE_NAMES.RESUME_PARSE,
  /**
   * @param {{ aiJobId: any, orgId: any, resumeId: any, fileId: any, fileBuffer: any, mimetype: any }} param0
   */
  async ({ aiJobId, orgId, resumeId, fileId, fileBuffer, mimetype }) => {
    let version = await resumeRepository.findVersionBySourceAiJob(orgId, resumeId, aiJobId);

    if (!version) {
      const { buffer, type } = await loadFile({ aiJobId, orgId, fileId, fileBuffer, mimetype });
      const { rawText, structuredData, security } = await resumeParserService.parseResume({ fileBuffer: buffer, mimetype: type});
      try {
        version = await resumeRepository.createVersion(orgId, resumeId, { rawText, structuredData, security, sourceAiJobId: aiJobId });
      } catch (err) {
        // Two deliveries raced past the check above; the unique index let one win.
        if (/** @type {any} */ (err).code !== 11000) throw err;
        version = await resumeRepository.findVersionBySourceAiJob(orgId, resumeId, aiJobId);
      }
    }

    await resumeRepository.setCurrentVersion(orgId, resumeId, /** @type {any} */ (version)._id, 'parsed');
    // The original is deleted in onDone, not here: onDone runs only for the claim that recorded the result, so a stale handler (its lease taken
    // over while it ran) cannot delete the file the newer claim is about to read (audit round 2, limitation 10).
    return { resumeId, versionId: String(/** @type {any} */ (version)._id), structuredData: typeof /** @type {any} */ (version).toObject === 'function' ? /** @type {any} */ (version).toObject().structuredData : /** @type {any} */ (version).structuredData };
  },
  {
    // A failed notification must never undo or re-run a parse that already succeeded
    // (runAiJob swallows and logs errors from here). The dedupe key makes a repeat harmless.
    /**
     * @param {{ aiJobId: any, orgId: any, userId: any, resumeId: any, fileId: any }} param0
     */
    onDone: async ({ aiJobId, orgId, userId, resumeId, fileId }, /** @type {{ versionId: any; }} */ result) => {
      await deleteFile(orgId, fileId); // parsed: the original is no longer needed (never throws; its TTL removes it otherwise)
      // The new version gets its embeddings in the background (RAG-01); never able to fail the parse.
      if (result?.versionId) await embeddingJobs.requestResumeVersionEmbedding(orgId, result.versionId, userId);
      await notificationService.notify(orgId, userId, {
        type: 'resume-parsed',
        message: 'Your resume has been parsed and is ready to review.',
        link: `/app/resumes/${resumeId}`,
        dedupeKey: `resume-parsed:${aiJobId}`,
      });
    },
    // Out of attempts: the resume shows as failed instead of "processing" forever.
    /**
     * @param {{ orgId: any, resumeId: any, fileId: any }} param0
     */
    onFinalFailure: async ({ orgId, resumeId, fileId }) => {
      await resumeRepository.markFailed(orgId, resumeId);
      await deleteFile(orgId, fileId);
    },
  }
);

const resumeRepository = require('../../modules/resumes/resume.repository');
const resumeParserService = require('../../ai/services/resumeParser.service');
const notificationService = require('../../modules/notifications/notification.service');
const { runAiJob } = require('../runAiJob');
const { QUEUE_NAMES } = require('../queues');

// The other half of resume.service.js's requestUpload(): the part that does the
// work, on a worker process instead of an HTTP request. The lifecycle (claim, retry,
// failure) is in runAiJob; this is only the parse.
//
// Safe to run again after a partial success. The version is keyed by the AiJob id
// (a unique index on resumeId + sourceAiJobId), so a retry finds the version the
// failed attempt already saved instead of parsing again and saving a second one.
module.exports = runAiJob(
  QUEUE_NAMES.RESUME_PARSE,
  async ({ aiJobId, orgId, resumeId, fileBuffer, mimetype }) => {
    let version = await resumeRepository.findVersionBySourceAiJob(orgId, resumeId, aiJobId);

    if (!version) {
      const { rawText, structuredData, security } = await resumeParserService.parseResume({
        fileBuffer: Buffer.from(fileBuffer, 'base64'),
        mimetype,
      });
      try {
        version = await resumeRepository.createVersion(orgId, resumeId, { rawText, structuredData, security, sourceAiJobId: aiJobId });
      } catch (err) {
        // Two deliveries raced past the check above; the unique index let one win.
        if (err.code !== 11000) throw err;
        version = await resumeRepository.findVersionBySourceAiJob(orgId, resumeId, aiJobId);
      }
    }

    await resumeRepository.setCurrentVersion(orgId, resumeId, version._id, 'parsed');
    return { resumeId, versionId: String(version._id), structuredData: typeof version.toObject === 'function' ? version.toObject().structuredData : version.structuredData };
  },
  {
    // A failed notification must never undo or re-run a parse that already succeeded
    // (runAiJob swallows and logs errors from here). The dedupe key makes a repeat harmless.
    onDone: ({ aiJobId, orgId, userId, resumeId }) =>
      notificationService.notify(orgId, userId, {
        type: 'resume-parsed',
        message: 'Your resume has been parsed and is ready to review.',
        link: `/app/resumes/${resumeId}`,
        dedupeKey: `resume-parsed:${aiJobId}`,
      }),
    // Out of attempts: the resume shows as failed instead of "processing" forever.
    onFinalFailure: ({ orgId, resumeId }) => resumeRepository.markFailed(orgId, resumeId),
  }
);

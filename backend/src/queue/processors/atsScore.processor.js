const resumeRepository = require('../../modules/resumes/resume.repository');
const jobRepository = require('../../modules/jobs/job.repository');
const atsScorerService = require('../../ai/services/atsScorer.service');
const { runAiJob } = require('../runAiJob');
const { QUEUE_NAMES } = require('../queues');

// Scoring is a pure overwrite of the version's latest ATS score, so running it again
// after a partial success is harmless. The lifecycle (claim, retry, failure) is in
// runAiJob.
/**
 * @param {{ orgId: any, resumeId: any, versionId: any, targetJobId: any }} param0
 */
module.exports = runAiJob(QUEUE_NAMES.ATS_SCORE, async ({ orgId, resumeId, versionId, targetJobId }) => {
  const version = await resumeRepository.findVersionByIdScoped(orgId, versionId);
  if (!version) throw new Error('Resume version not found');

  let jobDescription = null;
  if (targetJobId) {
    const targetJob = await jobRepository.findByIdScoped(orgId, targetJobId);
    jobDescription = targetJob ? targetJob.description : null;
  }

  const result = await atsScorerService.scoreResume({ structuredData: version.structuredData, jobDescription });

  await resumeRepository.updateVersionAtsScore(orgId, versionId, {
    score: result.score,
    breakdown: result.breakdown,
    missingKeywords: result.missingKeywords,
    targetJobId: targetJobId || null,
  });
  return { resumeId, ...result };
});

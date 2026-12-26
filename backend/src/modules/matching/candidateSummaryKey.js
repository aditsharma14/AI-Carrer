const resumeRepository = require('../resumes/resume.repository');

// The one place that says what a cached candidate summary belongs to: this job, this resume AND the resume's current version. A summary is a
// function of the resume's text, so a new version (the candidate edited it) must be a new summary; without the version the recruiter was shown
// the summary of the old text for the whole day the cache keeps it (CAR-1). Used by the click (matching.service) and by the pre-warm after
// ranking (candidateRanking.processor): two keys that differ would mean the pre-warm is never found, or an old summary is.
/**
 * @param {import('mongoose').Types.ObjectId | string} jobId
 * @param {{ resumeId: import('mongoose').Types.ObjectId, candidateOrgId: import('mongoose').Types.ObjectId }} application
 * @returns {Promise<string>}
 */
async function candidateSummaryKey(jobId, application) {
  const resume = await resumeRepository.findByIdScoped(application.candidateOrgId, application.resumeId);
  const version = resume?.currentVersionId; // populated: the version itself, or null when it is not this organization's
  return `candidate-summary:${jobId}:${application.resumeId}:${version?._id ?? 'no-version'}`;
}

module.exports = { candidateSummaryKey };

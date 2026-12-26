const crypto = require('node:crypto');
const resumeRepository = require('../resumes/resume.repository');

// The one place that says what a cached candidate summary belongs to: this job, this resume AND the resume's current version. A summary is a
// function of the resume's text, so a new version (the candidate edited it) must be a new summary; without the version the recruiter was shown
// the summary of the old text for the whole day the cache keeps it (CAR-1). Used by the click (matching.service) and by the pre-warm after
// ranking (candidateRanking.processor): two keys that differ would mean the pre-warm is never found, or an old summary is.
/**
 * @param {import('mongoose').Types.ObjectId | string} jobId
 * @param {{ resumeId: import('mongoose').Types.ObjectId, candidateOrgId: import('mongoose').Types.ObjectId }} application
 * @param {{ matchResult: { score: number, matchedSkills?: string[], gapSkills?: string[] }, name?: string }} prompt what the prompt is made from besides the resume
 * @returns {Promise<string>}
 */
async function candidateSummaryKey(jobId, application, { matchResult, name }) {
  const resume = await resumeRepository.findByIdScoped(application.candidateOrgId, application.resumeId);
  const version = resume?.currentVersionId; // populated: the version itself, or null when it is not this organization's
  // The prompt also holds the match result (score, matched skills, gaps) and the name: when matching runs again, or the person renames
  // themselves, the old summary describes someone else's numbers (CAR-1, second part).
  const prompt = JSON.stringify([matchResult.score, matchResult.matchedSkills ?? [], matchResult.gapSkills ?? [], name ?? '']);
  const digest = crypto.createHash('sha256').update(prompt).digest('hex').slice(0, 16);
  return `candidate-summary:${jobId}:${application.resumeId}:${version?._id ?? 'no-version'}:${digest}`;
}

module.exports = { candidateSummaryKey };

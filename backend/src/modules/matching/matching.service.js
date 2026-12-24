const matchingRepository = require('./matching.repository');
const applicationRepository = require('../jobs/application.repository');
const jobRepository = require('../jobs/job.repository');
const resumeRepository = require('../resumes/resume.repository');
const userRepository = require('../identity/user.repository');
const auditService = require('../audit/audit.service');
const ApiError = require('../../lib/ApiError');
const { withCache } = require('../../ai/cache/aiCache');
const { scoreJobsForResume } = require('../retrieval/seekerMatching');
const { calibrateScore } = require('../../ai/calibration/calibrate');
const { searchCandidates } = require('../retrieval/candidateSearch.service');
const candidateRankerService = require('../../ai/services/candidateRanker.service');
const hiringAgent = require('../../ai/agents/hiringAgent');
const { enqueueAiJob, QUEUE_NAMES } = require('../../queue/queues');

// The score a person sees: calibrated when a calibration for the current embedding model exists
// (so that "70" means about a 70% chance of a real fit), with the raw score kept alongside. A
// keyword-only score is not a similarity and is never calibrated. Calibration is monotone, so the
// order of results is unchanged.
/**
 * @param {number} raw
 * @param {string} kind
 */
function shownScore(raw, kind, { calibratable = true } = {}) {
  const result = calibratable ? calibrateScore(raw, { kind }) : { score: raw, calibrated: false };
  return { score: result.score, rawScore: raw, calibrated: result.calibrated };
}

const CANDIDATE_SUMMARY_CACHE_TTL_SECONDS = 60 * 60 * 24; // 1 day — keyed by resumeVersionId+jobId below

/**
 * @param {any} orgId
 * @param {any} userId
 */
async function getOwnLatestResume(orgId, userId) {
  const { items } = await resumeRepository.listByOrgUser(orgId, userId, { limit: 1 });
  if (!items[0]) throw ApiError.badRequest('Upload a resume before viewing job matches');
  return resumeRepository.findByIdScoped(orgId, items[0]._id);
}

// Async by default: a job can have hundreds of applications, each requiring
// an embedding call — this is exactly the "heavy task" category from
// docs/ARCHITECTURE.md §9 that must go through a queue rather than block an
// HTTP request.
/**
 * @param {any} orgId
 * @param {any} jobId
 * @param {any} userId
 */
async function triggerMatching(orgId, jobId, userId) {
  const job = await jobRepository.findByIdScoped(orgId, jobId);
  if (!job) throw ApiError.notFound('Job');

  return enqueueAiJob({
    orgId,
    type: 'job-matching',
    queueName: QUEUE_NAMES.JOB_MATCHING,
    jobName: 'match-job',
    createdBy: userId,
    // createdBy is duplicated into the payload (not just the AiJob doc)
    // because jobMatching.processor.js needs it on job.data to chain into
    // the candidate-ranking queue — see that processor's header comment.
    payload: { jobId: String(jobId), createdBy: String(userId) },
  });
}

// Synchronous — one job, one resume. Scored from the PERSISTED vectors of the resume and
// the job (no embedding call); if either has none yet the score is keyword-only and says so
// (`scoreMethod`), and the missing embedding is queued. See retrieval/seekerMatching.js.
/**
 * @param {{ score: any; scoreMethod: string; }} scored
 */
function seekerScoreFields(scored) {
  const shown = shownScore(scored.score, 'semantic', { calibratable: scored.scoreMethod === 'semantic' });
  return { matchScore: shown.score, rawScore: shown.rawScore, calibrated: shown.calibrated, scoreMethod: scored.scoreMethod };
}

/**
 * @param {any} candidateOrgId
 * @param {any} candidateUserId
 * @param {any} jobId
 */
async function getSeekerMatch(candidateOrgId, candidateUserId, jobId) {
  const job = await jobRepository.findOpenByIdAnyOrg(jobId);
  if (!job) throw ApiError.notFound('Job');

  const resume = await getOwnLatestResume(candidateOrgId, candidateUserId);
  const [scored] = await scoreJobsForResume({ resumeOrgId: candidateOrgId, resumeVersion: /** @type {any} */ (resume).currentVersionId, userId: candidateUserId, jobs: [job] });

  return {
    job: { title: job.title, location: job.location, description: job.description },
    ...seekerScoreFields(scored),
    matchedSkills: scored.matchedSkills,
    gapSkills: scored.gapSkills,
  };
}

// The seeker's job feed — cross-org by design (see job.repository.js). One page of jobs is
// scored against the seeker's resume from stored vectors: reads only, no embedding call per
// job (PERF-01). `degraded` is true when any job on the page only had a keyword score.
// Flat shape (not { job, ...match }) because JobCard.jsx renders this list and the
// recruiter's own job list with the same component.
/**
 * @param {any} candidateOrgId
 * @param {any} candidateUserId
 * @param {{ limit?: number | undefined; } | undefined} query
 */
async function listSeekerMatches(candidateOrgId, candidateUserId, query) {
  const resume = await getOwnLatestResume(candidateOrgId, candidateUserId);
  const { items, nextCursor } = await jobRepository.listOpenAcrossOrgs(query);

  const scored = await scoreJobsForResume({ resumeOrgId: candidateOrgId, resumeVersion: /** @type {any} */ (resume).currentVersionId, userId: candidateUserId, jobs: items });
  const byJob = new Map(scored.map((/** @type {{ jobId: any; }} */ s) => [s.jobId, s]));

  const matches = items.map((/** @type {{ _id: any; title: any; location: any; status: any; applicantCount: any; }} */ job) => {
    const result = byJob.get(String(job._id));
    return {
      id: String(job._id),
      title: job.title,
      location: job.location,
      status: job.status,
      applicantCount: job.applicantCount,
      ...seekerScoreFields(result),
    };
  });

  return { items: matches, nextCursor, degraded: matches.some((/** @type {{ scoreMethod: string; }} */ m) => m.scoreMethod === 'keyword') };
}

// Ranked candidates for a job — re-sorts whatever jobMatching.processor.js
// already persisted, then joins in just enough identity data (name) for the
// card view. No LLM call on this path at all.
//
// One findById per candidate below — fine at the list sizes a single job
// posting realistically sees; if this module ever needs to rank thousands of
// applicants per job, the first optimization is batching this into one
// User.find({_id: {$in: [...]}}) rather than reaching for anything fancier.
// A candidate whose account was deleted still has match results and applications;
// show a placeholder instead of failing the whole list (API-06).
const FORMER_CANDIDATE_NAME = 'Former candidate';

/**
 * @param {any} orgId
 * @param {any} jobId
 * @param {any} actorUserId
 */
async function listCandidates(orgId, jobId, actorUserId) {
  // A job of another organization and a job that exists nowhere answer the same way (404), so
  // the id cannot be used to learn whether a job exists elsewhere (round 2 audit m9).
  const job = await jobRepository.findByIdScoped(orgId, jobId);
  if (!job) throw ApiError.notFound('Job');
  const [matchResults, applications] = await Promise.all([
    matchingRepository.listByJob(orgId, jobId),
    applicationRepository.listAllByJob(orgId, jobId),
  ]);
  const ranked = candidateRankerService.rankByScore(matchResults);
  const statusByApplication = new Map(applications.map((a) => [String(a._id), a.status]));

  // A recruiter looking at people's applications is recorded (AUD-01): who, which job.
  await auditService.record(orgId, actorUserId, 'candidate.list_viewed', { targetType: 'Job', targetId: jobId, metadata: { count: ranked.length } });

  const rows = await Promise.all(
    ranked.map(async (result) => {
      const candidateUser = await userRepository.findById(result.candidateUserId);
      return {
        id: String(result.candidateUserId),
        // What the pipeline control needs: which application this row is, and where it stands.
        applicationId: String(result.applicationId),
        status: statusByApplication.get(String(result.applicationId)) ?? null,
        name: candidateUser?.name ?? FORMER_CANDIDATE_NAME,
        headline: result.matchedSkills.slice(0, 2).join(', ') || undefined,
        ranked: true,
        score: shownScore(result.score, 'pairwise').score,
        rawScore: result.score,
        rank: result.rank,
        topSkills: result.matchedSkills,
      };
    })
  );
  // Applicants nobody has scored yet (matching has not run, or they applied after it) are listed after the ranked ones, marked as not
  // ranked (P2-10). Before this the page said "No candidates yet" while the job said "1 applicants".
  const rankedApplications = new Set(ranked.map((r) => String(r.applicationId)));
  const unranked = await Promise.all(
    applications
      .filter((a) => !rankedApplications.has(String(a._id)))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map(async (application) => {
        const candidateUser = await userRepository.findById(application.candidateUserId);
        return {
          id: String(application.candidateUserId),
          applicationId: String(application._id),
          status: application.status ?? null,
          name: candidateUser?.name ?? FORMER_CANDIDATE_NAME,
          ranked: false,
          score: null,
          rawScore: null,
          rank: null,
          topSkills: [],
        };
      })
  );
  return [...rows, ...unranked];
}

/**
 * @param {any} orgId
 * @param {any} jobId
 * @param {import("mongoose").Types.ObjectId} candidateUserId
 * @param {any} actorUserId
 */
async function getCandidateDetail(orgId, jobId, candidateUserId, actorUserId) {
  if (!jobId) throw ApiError.badRequest('jobId is required to view a candidate');

  const application = await applicationRepository.findByJobAndCandidateScoped(orgId, jobId, candidateUserId);
  if (!application) throw ApiError.notFound('Candidate');

  const [candidateUser, matchResult, resume] = await Promise.all([
    userRepository.findById(candidateUserId),
    matchingRepository.findByJobAndApplication(orgId, jobId, application._id),
    resumeRepository.findByIdScoped(application.candidateOrgId, application.resumeId),
  ]);

  await auditService.record(orgId, actorUserId, 'candidate.viewed', {
    targetType: 'Application',
    targetId: application._id,
    metadata: { jobId: String(jobId), candidateUserId: String(candidateUserId) },
  });

  const structuredData = /** @type {any} */ (resume?.currentVersionId)?.structuredData;
  const security = /** @type {any} */ (resume?.currentVersionId)?.security;
  return {
    id: String(candidateUserId),
    applicationId: String(application._id),
    status: application.status,
    statusHistory: (application.statusHistory || []).map((entry) => ({
      from: entry.from ?? null,
      to: entry.to,
      by: String(entry.by),
      at: entry.at,
    })),
    // True when the resume contained text aimed at AI screening tools, which
    // was removed before parsing. Shown so a recruiter can look at the original.
    resumeFlagged: Boolean(security?.suspicious),
    flagReasons: security?.suspicious ? security.rules : [],
    name: candidateUser?.name ?? FORMER_CANDIDATE_NAME,
    headline: matchResult?.matchedSkills.slice(0, 2).join(', ') || undefined,
    score: matchResult ? shownScore(matchResult.score, 'pairwise').score : null,
    rawScore: matchResult?.score ?? null,
    topSkills: matchResult?.matchedSkills ?? [],
    experience: structuredData?.experience ?? [],
  };
}

// The one genuinely expensive per-candidate call in this module, and it's
// strictly on-demand (one recruiter click) — cached by resumeVersionId+jobId
// so re-opening the same candidate never re-bills the provider.
/**
 * @param {any} orgId
 * @param {any} jobId
 * @param {import("mongoose").Types.ObjectId} candidateUserId
 * @param {any} actorUserId
 */
async function generateCandidateSummary(orgId, jobId, candidateUserId, actorUserId) {
  const application = await applicationRepository.findByJobAndCandidateScoped(orgId, jobId, candidateUserId);
  if (!application) throw ApiError.notFound('Candidate');

  const matchResult = await matchingRepository.findByJobAndApplication(orgId, jobId, application._id);
  if (!matchResult) throw ApiError.notFound('Match result — run matching on this job first');

  const candidateUser = await userRepository.findById(candidateUserId);

  const cacheKey = `candidate-summary:${jobId}:${application.resumeId}`;
  const summary = await withCache(cacheKey, CANDIDATE_SUMMARY_CACHE_TTL_SECONDS, () =>
    hiringAgent.summarizeCandidate({
      orgId,
      userId: actorUserId,
      candidateProfile: { name: candidateUser?.name ?? FORMER_CANDIDATE_NAME },
      matchResult: { score: matchResult.score, matchedSkills: matchResult.matchedSkills, gapSkills: matchResult.gapSkills },
      candidateOrgId: application.candidateOrgId,
      resumeId: application.resumeId,
    })
  );
  return { summary };
}

module.exports = {
  triggerMatching,
  getSeekerMatch,
  listSeekerMatches,
  searchCandidates,
  listCandidates,
  getCandidateDetail,
  generateCandidateSummary,
};

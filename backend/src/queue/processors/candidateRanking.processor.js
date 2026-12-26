const { errorMessage } = require('../../lib/errorMessage');
const matchingRepository = require('../../modules/matching/matching.repository');
const applicationRepository = require('../../modules/jobs/application.repository');
const userRepository = require('../../modules/identity/user.repository');
const candidateRankerService = require('../../ai/services/candidateRanker.service');
const hiringAgent = require('../../ai/agents/hiringAgent');
const { withCache } = require('../../ai/cache/aiCache');
const { candidateSummaryKey } = require('../../modules/matching/candidateSummaryKey');
const logger = require('../../config/logger');
const { runAiJob } = require('../runAiJob');
const { QUEUE_NAMES } = require('../queues');

// Only the top tier gets a pre-generated summary — see
// matching.service.js's generateCandidateSummary for the same cost-control
// reasoning: the expensive per-candidate LLM call only ever runs for a small,
// deliberately bounded set, never the whole applicant pool.
const PREWARM_TOP_N = 3;
const CANDIDATE_SUMMARY_CACHE_TTL_SECONDS = 60 * 60 * 24;

// Invoked by queue/workers/aiWorker.js for a 'candidate-ranking' job, always
// chained from jobMatching.processor.js (see its header comment) — never
// triggered directly by a user action.
/**
 * @param {{ orgId: any, jobId: any, createdBy: any }} param0
 */
module.exports = runAiJob(QUEUE_NAMES.CANDIDATE_RANKING, async ({ orgId, jobId, createdBy }) => {
  const matchResults = await matchingRepository.listByJob(orgId, jobId);
  const ranked = candidateRankerService.rankByScore(matchResults);
  await matchingRepository.setRanks(orgId, jobId, ranked.map((r) => r.applicationId));

  for (const result of ranked.slice(0, PREWARM_TOP_N)) {
    /** @type {any} */
    const application = await applicationRepository.findByIdScoped(orgId, result.applicationId);
    /** @type {any} */
    const candidateUser = await userRepository.findById(application.candidateUserId);
    const cacheKey = await candidateSummaryKey(jobId, application, { matchResult: result, name: candidateUser.name });

    // Failure handling: a pre-warm that fails should never fail the whole
    // ranking job — the recruiter just gets a live (uncached) call instead
    // of an instant one the first time they open this candidate.
    try {
      await withCache(cacheKey, CANDIDATE_SUMMARY_CACHE_TTL_SECONDS, () =>
        hiringAgent.summarizeCandidate({
          orgId,
          userId: createdBy,
          candidateProfile: { name: candidateUser.name },
          matchResult: { score: result.score, matchedSkills: result.matchedSkills, gapSkills: result.gapSkills },
          candidateOrgId: application.candidateOrgId,
          resumeId: application.resumeId,
        })
      );
    } catch (err) {
      logger.error('candidate-summary pre-warm failed', { jobId, applicationId: result.applicationId, error: errorMessage(err) });
    }
  }

  return { jobId, rankedCount: ranked.length };
});

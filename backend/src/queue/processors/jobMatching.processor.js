const { errorMessage } = require('../../lib/errorMessage');
const jobRepository = require('../../modules/jobs/job.repository');
const applicationRepository = require('../../modules/jobs/application.repository');
const resumeRepository = require('../../modules/resumes/resume.repository');
const matchingRepository = require('../../modules/matching/matching.repository');
const jobMatcherService = require('../../ai/services/jobMatcher.service');
const notificationService = require('../../modules/notifications/notification.service');
const { enqueueAiJob, QUEUE_NAMES } = require('../queues');
const { runAiJob } = require('../runAiJob');
const { resumeTextForMatching } = require('../../modules/matching/resumeText');
const { namesByUserId } = require('../../modules/retrieval/accountNames');
const { maskSkills } = require('../../ai/privacy/maskAttributes');
const logger = require('../../config/logger');
const transaction = require('../../lib/transaction');

// Invoked by queue/workers/aiWorker.js for a 'job-matching' job — the other
// half of matching.service.js's triggerMatching(). One embedding call per
// application is exactly the kind of work that would block an HTTP request
// for an unpredictable amount of time on a job with dozens of applicants.
//
// The matching itself is a pure overwrite (upsertMany by application), so a retry is
// harmless. What happens AFTER it succeeds lives in onDone, which runAiJob runs once
// the result is recorded and whose failures it logs and swallows: matching already
// succeeded and its results are persisted, so a transient failure in "tell the
// recruiter" or "kick off ranking" must never retry the whole run (and its LLM calls).
module.exports = runAiJob(
  QUEUE_NAMES.JOB_MATCHING,
  /**
   * @param {{ orgId: any, jobId: any }} param0
   */
  async ({ orgId, jobId }) => {
    const targetJob = await jobRepository.findByIdScoped(orgId, jobId);
    if (!targetJob) throw new Error('Job not found');

    const applications = await applicationRepository.listAllByJob(orgId, jobId);

    const accountNames = await namesByUserId(applications.map((application) => application.candidateUserId));
    const withResumeContent = await Promise.all(
      applications.map(async (application) => {
        const resume = await resumeRepository.findByIdScoped(application.candidateOrgId, application.resumeId);
        return {
          applicationId: String(application._id),
          candidateUserId: application.candidateUserId,
          resumeText: resumeTextForMatching(/** @type {any} */ (resume?.currentVersionId)),
          resumeSkills: maskSkills(/** @type {any} */ (resume?.currentVersionId)?.structuredData?.skills),
          candidateNames: accountNames.get(String(application.candidateUserId)) ?? [],
        };
      })
    );

    const results = await jobMatcherService.matchApplicationsToJob({
      jobTitle: targetJob.title,
      jobDescription: targetJob.description,
      jobSkills: /** @type {any} */ (targetJob.requirements).skills,
      applications: withResumeContent,
    });

    const candidateByApplication = new Map(withResumeContent.map((a) => [a.applicationId, a.candidateUserId]));
    const scored = results.map((/** @type {{ applicationId: string; score: any; matchedSkills: any; gapSkills: any; }} */ r) => ({
      applicationId: r.applicationId,
      candidateUserId: candidateByApplication.get(r.applicationId),
      score: r.score,
      matchedSkills: r.matchedSkills,
      gapSkills: r.gapSkills,
    }));
    // Scoring took a while: someone may have withdrawn since the applications were loaded. A withdrawal deleted that person's score, and
    // writing it again would bring them back into the ranking. So the write is one transaction that first writes the job (it conflicts with
    // a withdrawal's counter write, which then runs again and is seen), and stores only the scores of applications that are still live.
    await transaction.run(async (session) => {
      await jobRepository.lockApplicants(orgId, jobId, { session });
      const live = await applicationRepository.liveIds(orgId, jobId, scored.map((/** @type {any} */ r) => r.applicationId), { session });
      await matchingRepository.upsertMany(orgId, jobId, scored.filter((/** @type {any} */ r) => live.has(String(r.applicationId))), { session });
    });

    return { jobId, matchedCount: results.length };
  },
  {
    /**
     * @param {{ aiJobId: any, orgId: any, jobId: any, createdBy: any }} param0
     */
    onDone: async ({ aiJobId, orgId, jobId, createdBy }, /** @type {{ matchedCount: any; }} */ result) => {
      // Each follow-up is isolated, so a failure in one does not stop the other.
      try {
        const targetJob = await jobRepository.findByIdScoped(orgId, jobId);
        await notificationService.notify(orgId, createdBy, {
          type: 'matching-complete',
          message: `Candidate matching is complete for "${targetJob?.title ?? 'your job'}" — ${result.matchedCount} candidate(s) scored.`,
          link: `/app/candidates?jobId=${jobId}`,
          dedupeKey: `matching-complete:${aiJobId}`,
        });
      } catch (notifyErr) {
        logger.error('matching-complete notification failed (matching itself succeeded)', { aiJobId, jobId, error: errorMessage(notifyErr) });
      }

      // Deliberate, narrow exception to this codebase's usual "one user action, one
      // queued job" rule: ranking and pre-warming the top candidates' AI summaries are
      // meaningless without matching having just finished, and the recruiter only ever
      // takes the single "Run candidate matching" action, so the chain happens here.
      // onDone runs once per AiJob (a re-delivered finished job is acknowledged before
      // it gets here), so this does not create a second ranking job.
      try {
        await enqueueAiJob({
          orgId,
          type: 'candidate-ranking',
          queueName: QUEUE_NAMES.CANDIDATE_RANKING,
          jobName: 'rank-candidates',
          createdBy,
          // The ranking job's candidate summaries are produced for this user (agent run owner and role).
          payload: { jobId: String(jobId), createdBy: String(createdBy) },
        });
      } catch (chainErr) {
        // Matching results are already saved; failing to kick off ranking is a
        // recoverable gap (an operator can re-trigger it), not a reason to retry.
        logger.error('failed to enqueue candidate-ranking after job-matching succeeded', { aiJobId, jobId, error: errorMessage(chainErr) });
      }
    },
  }
);

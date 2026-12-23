const express = require('express');

const identityRoutes = require('../modules/identity/identity.routes');
const accountLifecycleRoutes = require('../modules/identity/accountLifecycle.routes');
const inviteRoutes = require('../modules/identity/invite.routes');
const resumeRoutes = require('../modules/resumes/resume.routes');
const coachingRoutes = require('../modules/coaching/coaching.routes');
const matchingRoutes = require('../modules/matching/matching.routes');
const jobRoutes = require('../modules/jobs/job.routes');
const applicationRoutes = require('../modules/jobs/application.routes');
const notificationRoutes = require('../modules/notifications/notification.routes');
const interviewRoutes = require('../modules/interview/interview.routes');
const learningRoutes = require('../modules/learning/learning.routes');
const agentRunRoutes = require('../modules/agentRuns/agentRun.routes');
const analyticsRoutes = require('../modules/analytics/analytics.routes');
const aiJobRoutes = require('../modules/aiJobs/aiJob.routes');
const auditRoutes = require('../modules/audit/audit.routes');
const demoRoutes = require('../modules/demo/demo.routes');
const feedbackRoutes = require('../modules/feedback/feedback.routes');

const router = express.Router();

// Mount order matters for exactly one pair here: matching.routes.js's
// literal GET '/jobs/matches' and job.routes.js's dynamic GET '/jobs/:jobId'
// have the same path shape, and Express resolves routes in the order their
// routers were registered — matching MUST come before jobs, or '/jobs/matches'
// would be swallowed by '/jobs/:jobId' with jobId='matches'. See both routes
// files' own header comments. Every other router here is independent of
// mount order.
router.use(identityRoutes);
router.use(accountLifecycleRoutes);
router.use(inviteRoutes);
router.use(resumeRoutes);
router.use(coachingRoutes);
router.use(matchingRoutes);
router.use(jobRoutes);
router.use(applicationRoutes);
router.use(notificationRoutes);
router.use(interviewRoutes);
router.use(learningRoutes);
router.use(agentRunRoutes);
router.use(analyticsRoutes);
router.use(aiJobRoutes);
router.use(auditRoutes);
router.use(demoRoutes);
router.use(feedbackRoutes);

module.exports = router;

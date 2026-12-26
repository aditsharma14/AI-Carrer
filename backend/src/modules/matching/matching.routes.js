const express = require('express');
const { orgFairShare } = require('../../middleware/orgFairShare.middleware');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope } = require('../../middleware/policy');
const { requirePermission } = require('../../middleware/rbac.middleware');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const matchingController = require('./matching.controller');
const { searchCandidatesSchema, listCandidatesSchema, jobIdSchema, listMatchesSchema, candidateDetailSchema, candidateSummarySchema } = require('./matching.validation');

const router = express.Router();

// IMPORTANT — mount this router BEFORE job.routes.js in routes/index.js.
// GET '/jobs/matches' below is a literal path with the same segment count as
// job.routes.js's dynamic GET '/jobs/:jobId' — whichever router is mounted
// first wins that match in Express's route-resolution order. See
// job.routes.js's matching header comment.

// Seeker-facing — self-scoped (operates only on the calling user's own
// resume/applications), so no requirePermission/requireRole, same precedent
// as coaching.routes.js's skill-gap and session endpoints.
router.get('/jobs/matches', authenticate, resolveTenant(), selfScope("a seeker reading their own matches; scoped to the caller in the service"), validate(listMatchesSchema), asyncHandler(matchingController.listSeekerMatches));
router.get('/jobs/:jobId/match', authenticate, resolveTenant(), selfScope("a seeker reading their own matches; scoped to the caller in the service"), validate(jobIdSchema), asyncHandler(matchingController.getSeekerMatch));

// Recruiter-facing.
router.post(
  '/jobs/:jobId/match',
  authenticate,
  resolveTenant(),
  requirePermission('candidate:rank'),
  validate(jobIdSchema), asyncHandler(matchingController.triggerMatching)
);
router.get(
  '/jobs/:jobId/candidates',
  authenticate,
  resolveTenant(),
  requirePermission('candidate:view'),
  validate(listCandidatesSchema), asyncHandler(matchingController.listCandidates)
);
// Literal path: must be registered before '/candidates/:candidateId' below, which would
// otherwise take 'search' as a candidate id.
router.get(
  '/candidates/search',
  authenticate,
  resolveTenant(),
  requirePermission('candidate:view'),
  // 'general', not 'aiHeavy': one cached query embedding per distinct query, no model completion.
  rateLimitTier('general'),
  validate(searchCandidatesSchema),
  asyncHandler(matchingController.searchCandidates)
);
router.get(
  '/candidates/:candidateId',
  authenticate,
  resolveTenant(),
  requirePermission('candidate:view'),
  validate(candidateDetailSchema), asyncHandler(matchingController.getCandidate)
);
router.post(
  '/jobs/:jobId/candidates/:candidateId/summary',
  authenticate,
  resolveTenant(),
  requirePermission('candidate:view'),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  validate(candidateSummarySchema), asyncHandler(matchingController.generateCandidateSummary)
);

module.exports = router;

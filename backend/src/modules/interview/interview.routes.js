const express = require('express');
const { orgFairShare } = require('../../middleware/orgFairShare.middleware');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const interviewController = require('./interview.controller');
const { generateInterviewSchema, startMockSessionSchema, respondSchema, listSessionsSchema, sessionIdSchema } = require('./interview.validation');

const router = express.Router();

// Self-scoped throughout — generate operates on either the caller's own
// practice request (targetRole) or a job already scoped to the caller's own
// org (jobId, checked in interview.service.js via jobRepository.findByIdScoped),
// and every mock-sessions route only ever touches the calling user's own
// sessions. No requirePermission/requireRole needed, same precedent as
// coaching.routes.js and matching.routes.js's seeker-facing routes.
router.post(
  '/interviews/generate',
  authenticate,
  resolveTenant(), selfScope("the caller's own interview practice data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  validate(generateInterviewSchema),
  asyncHandler(interviewController.generate)
);

router.get('/interviews/mock-sessions', authenticate, resolveTenant(), selfScope("the caller's own interview practice data; scoped to the caller in the service"), validate(listSessionsSchema), asyncHandler(interviewController.listMockSessions));
router.post(
  '/interviews/mock-sessions',
  authenticate,
  resolveTenant(), selfScope("the caller's own interview practice data; scoped to the caller in the service"),
  validate(startMockSessionSchema),
  asyncHandler(interviewController.startMockSession)
);
router.get('/interviews/mock-sessions/:sessionId', authenticate, resolveTenant(), selfScope("the caller's own interview practice data; scoped to the caller in the service"), validate(sessionIdSchema), asyncHandler(interviewController.getMockSession));
router.post(
  '/interviews/mock-sessions/:sessionId/respond',
  authenticate,
  resolveTenant(), selfScope("the caller's own interview practice data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  validate(respondSchema),
  asyncHandler(interviewController.respond)
);

module.exports = router;

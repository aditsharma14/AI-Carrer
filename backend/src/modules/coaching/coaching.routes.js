const express = require('express');
const { orgFairShare } = require('../../middleware/orgFairShare.middleware');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope, noInput } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const coachingController = require('./coaching.controller');
const { sendMessageSchema, skillGapQuerySchema } = require('./coaching.validation');

const router = express.Router();

// Registered before '/coaching/skill-gap/:something'-shaped routes would be
// needed — there are none here, but kept first for readability/consistency
// with the rest of the codebase's "specific paths before :param paths" rule.
router.get(
  '/coaching/skill-gap/latest',
  authenticate,
  resolveTenant(), selfScope("the caller's own coaching data; scoped to the caller in the service"),
  noInput('reads only the access token'), asyncHandler(coachingController.getLatestSkillGap)
);

router.get(
  '/coaching/skill-gap',
  authenticate,
  resolveTenant(), selfScope("the caller's own coaching data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  validate(skillGapQuerySchema),
  asyncHandler(coachingController.getSkillGap)
);

router.get('/coaching/sessions', authenticate, resolveTenant(), selfScope("the caller's own coaching data; scoped to the caller in the service"), noInput('reads only the access token'), asyncHandler(coachingController.listSessions));
router.post('/coaching/sessions', authenticate, resolveTenant(), selfScope("the caller's own coaching data; scoped to the caller in the service"), noInput('opens an empty session for the caller; reads nothing from the request'), asyncHandler(coachingController.createSession));
router.post(
  '/coaching/sessions/:sessionId/messages',
  authenticate,
  resolveTenant(), selfScope("the caller's own coaching data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  validate(sendMessageSchema),
  asyncHandler(coachingController.sendMessage)
);
router.post(
  '/coaching/sessions/:sessionId/messages/stream',
  authenticate,
  resolveTenant(), selfScope("the caller's own coaching data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  validate(sendMessageSchema),
  asyncHandler(coachingController.streamMessage)
);

module.exports = router;

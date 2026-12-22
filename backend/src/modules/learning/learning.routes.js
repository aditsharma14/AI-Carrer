const express = require('express');
const { orgFairShare } = require('../../middleware/orgFairShare.middleware');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope, noInput } = require('../../middleware/policy');
const validate = require('../../middleware/validate.middleware');
const { recommendationsSchema, proposePlanSchema } = require('./learning.validation');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const learningController = require('./learning.controller');

const router = express.Router();

// Self-scoped — both routes only ever read/generate the calling user's own
// recommendations, no requirePermission/requireRole needed (same precedent
// as coaching.routes.js).
router.get('/learning/recommendations/latest', authenticate, resolveTenant(), selfScope("the caller's own learning data; scoped to the caller in the service"), noInput('reads only the access token'), asyncHandler(learningController.getLatest));
router.get(
  '/learning/recommendations',
  authenticate,
  resolveTenant(), selfScope("the caller's own learning data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  validate(recommendationsSchema), asyncHandler(learningController.getRecommendations)
);

router.post(
  '/learning/plans',
  authenticate,
  resolveTenant(), selfScope("the caller's own learning data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  validate(proposePlanSchema), asyncHandler(learningController.proposePlan)
);

module.exports = router;

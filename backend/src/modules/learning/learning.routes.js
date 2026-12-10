const express = require('express');
const { orgFairShare } = require('../../middleware/orgFairShare.middleware');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const learningController = require('./learning.controller');

const router = express.Router();

// Self-scoped — both routes only ever read/generate the calling user's own
// recommendations, no requirePermission/requireRole needed (same precedent
// as coaching.routes.js).
router.get('/learning/recommendations/latest', authenticate, resolveTenant(), selfScope("the caller's own learning data; scoped to the caller in the service"), asyncHandler(learningController.getLatest));
router.get(
  '/learning/recommendations',
  authenticate,
  resolveTenant(), selfScope("the caller's own learning data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  asyncHandler(learningController.getRecommendations)
);

router.post(
  '/learning/plans',
  authenticate,
  resolveTenant(), selfScope("the caller's own learning data; scoped to the caller in the service"),
  rateLimitTier('aiHeavy'),
  orgFairShare(),
  asyncHandler(learningController.proposePlan)
);

module.exports = router;

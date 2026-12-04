const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const controller = require('./agentRun.controller');
const { getRunSchema, decisionSchema } = require('./agentRun.validation');

const router = express.Router();

// A run belongs to the person who started it. The service enforces it: the decision is the
// owner's alone, and a run is readable by its owner or an org_admin; anyone else gets a 404.
const OWN = "the caller's own agent run; owner (or, to read, an org_admin) is enforced in the service";

router.get(
  '/agent-runs/:runId',
  authenticate, resolveTenant(), selfScope(OWN), rateLimitTier('general'),
  validate(getRunSchema),
  asyncHandler(controller.getRun)
);
router.post(
  '/agent-runs/:runId/decision',
  authenticate, resolveTenant(), selfScope(OWN), rateLimitTier('general'),
  validate(decisionSchema),
  asyncHandler(controller.decide)
);

module.exports = router;

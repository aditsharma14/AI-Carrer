const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const { selfScope } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const applicationController = require('./application.controller');
const { listMyApplicationsSchema, applicationIdSchema } = require('./application.validation');

const router = express.Router();

// A candidate's own applications. No resolveTenant(): the applications live in the employer's organization, not the candidate's, and
// every query here is keyed by the caller's own user id (ADR 0038).
router.get('/applications', authenticate, rateLimitTier('general'), selfScope("the caller's own applications; the query is filtered by the caller's user id"), validate(listMyApplicationsSchema), asyncHandler(applicationController.listMine));
router.post('/applications/:applicationId/withdraw', authenticate, rateLimitTier('general'), selfScope("the caller withdrawing their own application; the update only matches a row that names the caller"), validate(applicationIdSchema), asyncHandler(applicationController.withdraw));

module.exports = router;

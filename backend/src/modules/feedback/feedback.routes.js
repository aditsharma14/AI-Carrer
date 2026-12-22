const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { requireRole } = require('../../middleware/rbac.middleware');
const { selfScope, noInput } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const controller = require('./feedback.controller');
const { feedbackSchema } = require('./feedback.validation');

const router = express.Router();

// Anyone signed in can leave feedback in the organization they are acting in; only an administrator reads their organization's notes.
router.post('/feedback', authenticate, resolveTenant(), rateLimitTier('general'), selfScope("writes one note under the caller's own user and organization, both taken from the session"), validate(feedbackSchema), asyncHandler(controller.submit));
router.get('/feedback', authenticate, resolveTenant(), requireRole('org_admin'), noInput('lists the organization\'s notes; the organization comes from the session'), asyncHandler(controller.list));

module.exports = router;

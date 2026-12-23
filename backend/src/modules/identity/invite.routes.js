const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope, noInput } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const { requirePermission } = require('../../middleware/rbac.middleware');
const inviteController = require('./invite.controller');
const { inviteMemberSchema, inviteIdSchema } = require('./invite.validation');

const router = express.Router();

// --- administrator: invite, list what is pending, cancel (ADR 0037) -----------------------------------------------------
router.post('/organizations/invites', authenticate, resolveTenant(), requirePermission('org:manage'), validate(inviteMemberSchema), asyncHandler(inviteController.inviteMember));
router.get('/organizations/invites', authenticate, resolveTenant(), requirePermission('org:manage'), noInput('reads only the access token and the organization header'), asyncHandler(inviteController.listPending));
router.delete('/organizations/invites/:inviteId', authenticate, resolveTenant(), requirePermission('org:manage'), validate(inviteIdSchema), asyncHandler(inviteController.cancel));

// --- the invited person: their own invitations, which no organization header can name -----------------------------------
// No resolveTenant(): an invitation is for someone who is not yet a member of the organization that sent it.
router.get('/invites', authenticate, rateLimitTier('general'), selfScope("the caller's own invitations; the query is filtered by the caller's user id"), noInput('reads only the access token'), asyncHandler(inviteController.listMine));
router.post('/invites/:inviteId/accept', authenticate, rateLimitTier('general'), selfScope("the caller answering their own invitation; the update only matches a row that names the caller"), validate(inviteIdSchema), asyncHandler(inviteController.accept));
router.post('/invites/:inviteId/decline', authenticate, rateLimitTier('general'), selfScope("the caller answering their own invitation; the delete only matches a row that names the caller"), validate(inviteIdSchema), asyncHandler(inviteController.decline));

module.exports = router;

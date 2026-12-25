const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope, publicRoute, noInput } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const { refreshLimit, countsEveryAttemptButBusy, countsWrongPassword, countsFailure, validateCountingMalformed } = require('../../middleware/authLimits');
const { signInGuard } = require('./signInGuard');
const validate = require('../../middleware/validate.middleware');
const { requirePermission } = require('../../middleware/rbac.middleware');
const { requireCustomHeader } = require('../../middleware/csrf.middleware');
const identityController = require('./identity.controller');
const { removeMemberSchema, changeMemberRoleSchema,
  signupSchema,
  invitationPreviewSchema,
  loginSchema,
  updateProfileSchema,
  changePasswordSchema,
  updateOrgSettingsSchema,
} = require('./identity.validation');

const router = express.Router();

// --- auth: no authenticate() needed yet, this IS how a session begins ------
router.post('/auth/signup', countsFailure('signupFailed'), countsEveryAttemptButBusy('signup'), publicRoute('this is how a session begins: no session exists yet'), validateCountingMalformed(signupSchema), asyncHandler(identityController.signup));
router.post('/auth/invitation', countsFailure('invitationLink'), publicRoute('read before signing up, from the link in the invitation email: the single-use token in the body is the proof, and nothing is changed or spent'), validate(invitationPreviewSchema), asyncHandler(identityController.invitationPreview));
router.post('/auth/login', countsWrongPassword('login'), publicRoute('this is how a session begins: no session exists yet'), validateCountingMalformed(loginSchema), signInGuard, asyncHandler(identityController.login));
router.post('/auth/refresh', refreshLimit(), publicRoute('this is how a session begins: no session exists yet'), requireCustomHeader, noInput('reads only the refresh cookie'), asyncHandler(identityController.refresh));

router.post('/auth/logout', authenticate, rateLimitTier('general'), selfScope("the caller's own account"), requireCustomHeader, noInput('reads only the refresh cookie'), asyncHandler(identityController.logout));
router.post('/auth/logout-all', authenticate, rateLimitTier('general'), selfScope("the caller's own account"), requireCustomHeader, noInput('acts on the session in the access token; reads nothing from the request'), asyncHandler(identityController.logoutEverywhere));
router.get('/auth/me', authenticate, rateLimitTier('general'), selfScope("the caller's own account"), noInput('reads only the access token'), asyncHandler(identityController.me));

// --- profile -----------------------------------------------------------------
router.patch('/users/me', authenticate, rateLimitTier('general'), selfScope("the caller's own account"), validate(updateProfileSchema), asyncHandler(identityController.updateProfile));
router.post(
  '/users/me/password',
  authenticate, rateLimitTier('auth'), selfScope("the caller's own account"),
  validate(changePasswordSchema),
  asyncHandler(identityController.changePassword)
);

// --- organization --------------------------------------------------------------
// my-memberships has no resolveTenant() — it's how the frontend discovers
// which org(s) to even offer as "active," so it can't depend on one already
// being resolved.
router.get('/organizations/my-memberships', authenticate, rateLimitTier('general'), selfScope("lists the caller's own memberships, which is how the client learns which organization to name"), noInput('reads only the access token'), asyncHandler(identityController.listMyMemberships));

router.get('/organizations/settings', authenticate, resolveTenant(), selfScope("any member of the organization may read its own settings and member list"), noInput('reads only the access token and the organization header'), asyncHandler(identityController.getOrgSettings));
router.patch(
  '/organizations/settings',
  authenticate,
  resolveTenant(),
  requirePermission('org:manage'),
  validate(updateOrgSettingsSchema),
  asyncHandler(identityController.updateOrgSettings)
);

router.get('/organizations/members', authenticate, resolveTenant(), selfScope("any member of the organization may read its own settings and member list"), noInput('reads only the access token and the organization header'), asyncHandler(identityController.listMembers));
router.delete(
  '/organizations/members/:membershipId',
  authenticate,
  resolveTenant(),
  requirePermission('org:manage'),
  validate(removeMemberSchema), asyncHandler(identityController.removeMember)
);
router.patch(
  '/organizations/members/:membershipId',
  authenticate,
  resolveTenant(),
  requirePermission('org:manage'),
  validate(changeMemberRoleSchema), asyncHandler(identityController.changeMemberRole)
);

module.exports = router;

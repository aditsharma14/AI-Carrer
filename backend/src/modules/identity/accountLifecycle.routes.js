const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const { selfScope, publicRoute, noInput } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const { countsFailure } = require('../../middleware/authLimits');
const validate = require('../../middleware/validate.middleware');
const controller = require('./accountLifecycle.controller');
const { forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema, exportAccountSchema, deleteAccountSchema, requestEmailChangeSchema, confirmEmailChangeSchema } = require('./accountLifecycle.validation');

// Email verification, password reset, account export and account deletion.
const router = express.Router();

const NO_SESSION = 'a person who cannot sign in has no session; the single-use token in the body is the proof';

router.post('/auth/forgot-password', rateLimitTier('forgot'), publicRoute(NO_SESSION), validate(forgotPasswordSchema), asyncHandler(controller.forgotPassword));
router.post('/auth/reset-password', countsFailure('resetLink'), publicRoute(NO_SESSION), validate(resetPasswordSchema), asyncHandler(controller.resetPassword));
router.post('/auth/verify-email', countsFailure('verifyLink'), publicRoute('the link is opened from an email, often on a device with no session; the single-use token is the proof'), validate(verifyEmailSchema), asyncHandler(controller.verifyEmail));
router.post('/auth/verify-email/resend', authenticate, rateLimitTier('auth'), selfScope("sends a link to the caller's own address"), noInput('sends to the address on the signed-in account; reads nothing from the request'), asyncHandler(controller.resendVerification));

router.post('/users/me/email', authenticate, rateLimitTier('auth'), selfScope("asks to change the caller's own sign-in address, after the caller's password is checked again; nothing changes until the link sent to the new address is opened"), validate(requestEmailChangeSchema), asyncHandler(controller.requestEmailChange));
router.post('/auth/confirm-email-change', countsFailure('emailChangeLink'), publicRoute('the link is opened from an email, often on a device with no session; the single-use token is the proof'), validate(confirmEmailChangeSchema), asyncHandler(controller.confirmEmailChange));

// Both repeat the password (re-authentication) on top of the access token.
router.post('/users/me/export', authenticate, rateLimitTier('auth'), selfScope("reads only the caller's own data, after the caller's password is checked again"), validate(exportAccountSchema), asyncHandler(controller.exportAccount));
router.delete('/users/me', authenticate, rateLimitTier('auth'), selfScope("deletes only the caller's own account, after the caller's password is checked again"), validate(deleteAccountSchema), asyncHandler(controller.deleteAccount));

module.exports = router;

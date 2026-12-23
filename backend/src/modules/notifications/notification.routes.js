const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const { selfScope, noInput } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const controller = require('./notification.controller');
const { listNotificationsSchema, notificationIdSchema } = require('./notification.validation');

const router = express.Router();

// The caller's own notifications, across every organization they are in. No resolveTenant(): the filter is the caller's user id.
const OWN = "the caller's own notifications; every query is filtered by the caller's user id";
router.get('/notifications', authenticate, rateLimitTier('general'), selfScope(OWN), validate(listNotificationsSchema), asyncHandler(controller.list));
router.get('/notifications/unread-count', authenticate, rateLimitTier('general'), selfScope(OWN), noInput('reads only the access token'), asyncHandler(controller.unreadCount));
router.post('/notifications/read-all', authenticate, rateLimitTier('general'), selfScope(OWN), noInput('reads only the access token'), asyncHandler(controller.markAllRead));
router.post('/notifications/:notificationId/read', authenticate, rateLimitTier('general'), selfScope(OWN), validate(notificationIdSchema), asyncHandler(controller.markRead));

module.exports = router;

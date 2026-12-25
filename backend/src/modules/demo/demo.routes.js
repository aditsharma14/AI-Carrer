const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const { publicRoute, noInput } = require('../../middleware/policy');
const rateLimitTier = require('../../middleware/rateLimit.middleware');
const validate = require('../../middleware/validate.middleware');
const controller = require('./demo.controller');
const { demoLoginSchema } = require('./demo.validation');

// The public demo (DEMO_MODE): the sign-in buttons. Both routes answer 404 unless DEMO_MODE=true, so a normal deployment exposes nothing.
const router = express.Router();

const NO_SESSION = 'the demo sign-in is how a visitor gets a session; it only lists or opens the seeded synthetic accounts, and only when DEMO_MODE=true';

router.get('/demo/accounts', rateLimitTier('demo'), publicRoute(NO_SESSION), noInput('lists the fixed demo accounts; reads nothing from the request'), asyncHandler(controller.accounts));
router.post('/demo/login', rateLimitTier('demo'), publicRoute(NO_SESSION), validate(demoLoginSchema), asyncHandler(controller.login));

module.exports = router;

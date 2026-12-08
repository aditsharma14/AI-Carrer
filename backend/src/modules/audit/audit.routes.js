const express = require('express');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { requireRole } = require('../../middleware/rbac.middleware');
const validate = require('../../middleware/validate.middleware');
const auditController = require('./audit.controller');
const { listAuditLogSchema } = require('./audit.validation');

const router = express.Router();

// R-22: "who viewed this candidate, who changed that". Only an organization administrator reads the organization's log; the log
// lists the organization of the request's tenant and nothing else.
router.get('/audit-log', authenticate, resolveTenant(), requireRole('org_admin'), validate(listAuditLogSchema), asyncHandler(auditController.list));

module.exports = router;

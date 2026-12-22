const express = require('express');
const { idempotent } = require('../../middleware/idempotency.middleware');
const asyncHandler = require('../../lib/asyncHandler');
const authenticate = require('../../middleware/auth.middleware');
const resolveTenant = require('../../middleware/tenant.middleware');
const { selfScope } = require('../../middleware/policy');
const { requirePermission, requireRole } = require('../../middleware/rbac.middleware');
const validate = require('../../middleware/validate.middleware');
const jobController = require('./job.controller');
const { createJobSchema, updateJobSchema, listJobsQuerySchema, updateApplicationStatusSchema, jobIdSchema } = require('./job.validation');

const RECRUITER_ROLES = ['org_admin', 'hiring_manager', 'recruiter'];

const router = express.Router();

// IMPORTANT — route-ordering hazard across files: matching.routes.js
// registers a literal '/jobs/matches' path that looks like this module's
// dynamic '/jobs/:jobId'. Whichever router routes/index.js mounts first wins
// for any overlapping literal segment, exactly like Express resolves routes
// within a single file in registration order. routes/index.js MUST mount
// matching.routes.js before job.routes.js — see its own header comment.

// Recruiter-facing CRUD.
router.get('/jobs', authenticate, resolveTenant(), requireRole(...RECRUITER_ROLES), validate(listJobsQuerySchema), asyncHandler(jobController.listJobs));
router.post('/jobs', authenticate, resolveTenant(), requirePermission('job:create'), idempotent(), validate(createJobSchema), asyncHandler(jobController.createJob));
router.get('/jobs/:jobId', authenticate, resolveTenant(), requireRole(...RECRUITER_ROLES), validate(jobIdSchema), asyncHandler(jobController.getJob));
router.patch('/jobs/:jobId', authenticate, resolveTenant(), requirePermission('job:edit:own'), validate(updateJobSchema), asyncHandler(jobController.updateJob));

// Pipeline: a recruiter moves an application to its next stage. 'candidate:*' (not
// just 'candidate:view') because this changes a hiring decision.
router.patch(
  '/jobs/:jobId/applications/:applicationId/status',
  authenticate,
  resolveTenant(),
  requirePermission('candidate:*'),
  validate(updateApplicationStatusSchema),
  asyncHandler(jobController.updateApplicationStatus)
);

// Seeker-facing — applying is the one write where the acting org isn't
// req.tenant.id (the job lives in a different org than the candidate's own).
// See job.service.js's applyToJob() and application.model.js for why.
router.post('/jobs/:jobId/apply', authenticate, resolveTenant(), selfScope("a seeker applying as themselves; the candidate is always the caller"), idempotent(), validate(jobIdSchema), asyncHandler(jobController.applyToJob));

module.exports = router;

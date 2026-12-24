const { z } = require('zod');
const { objectId, cursor } = require('../../lib/validators');
const { RECRUITER_TARGETS, STATUSES } = require('./application.transitions');

const createJobSchema = z.object({
  body: z.object({
    title: z.string().min(2).max(120),
    location: z.string().max(120).optional(),
    employmentType: z.enum(['full_time', 'part_time', 'contract', 'internship']).optional(),
    description: z.string().min(20).max(8000),
    status: z.enum(['draft', 'open']).optional(),
  }),
});

const updateJobSchema = z.object({
  params: z.object({ jobId: objectId }),
  body: z.object({
    title: z.string().min(2).max(120).optional(),
    location: z.string().max(120).optional(),
    employmentType: z.enum(['full_time', 'part_time', 'contract', 'internship']).optional(),
    description: z.string().min(20).max(8000).optional(),
    status: z.enum(['draft', 'open', 'closed']).optional(),
    // The revision of the text the form was filled from (GET /jobs/:jobId). Optional so older clients keep working; without it the last write wins.
    contentRev: z.number().int().min(0).optional(),
  }),
});

const listJobsQuerySchema = z.object({
  query: z.object({
    cursor: cursor.optional(),
    status: z.enum(['draft', 'open', 'closed']).optional(),
    search: z.string().optional(),
  }),
});

const updateApplicationStatusSchema = z.object({
  params: z.object({ jobId: objectId, applicationId: objectId }),
  body: z.object({
    status: z.enum(/** @type {[string, ...string[]]} */ (RECRUITER_TARGETS)),
    // The status the recruiter saw when they chose the move. Optional so older clients keep working; given, a different current status is a 409 STALE_EDIT.
    expectedStatus: z.enum(/** @type {[string, ...string[]]} */ (STATUSES)).optional(),
  }),
});

// The routes that take only the job's id: read one, apply.
const jobIdSchema = z.object({ params: z.object({ jobId: objectId }) });

module.exports = { createJobSchema, updateJobSchema, listJobsQuerySchema, updateApplicationStatusSchema, jobIdSchema };

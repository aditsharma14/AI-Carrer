const { z } = require('zod');
const { objectId, cursor } = require('../../lib/validators');

const experienceSchema = z.object({
  title: z.string().min(1),
  company: z.string().min(1),
  startDate: z.string().min(1),
  endDate: z.string().optional(),
  description: z.string().optional(),
});

const educationSchema = z.object({
  school: z.string().min(1),
  degree: z.string().min(1),
  year: z.string().optional(),
});

const createManualResumeSchema = z.object({
  body: z.object({
    title: z.string().min(1).max(160),
    summary: z.string().max(600).optional(),
    skills: z.array(z.string()).default([]),
    experience: z.array(experienceSchema).default([]),
    education: z.array(educationSchema).default([]),
  }),
});

// Every field is optional, but an empty update is a mistake worth reporting.
// Defaults are deliberately absent: an omitted field must mean "leave it as
// it is", not "reset it to empty".
const updateResumeSchema = z.object({
  params: z.object({ resumeId: objectId }),
  body: z
    .object({
      title: z.string().min(1).max(160).optional(),
      summary: z.string().max(600).optional(),
      skills: z.array(z.string()).optional(),
      experience: z.array(experienceSchema).optional(),
      education: z.array(educationSchema).optional(),
    })
    .refine((fields) => Object.keys(fields).length > 0, { message: 'Provide at least one field to update' }),
});

const requestAtsScoreSchema = z.object({
  params: z.object({ resumeId: objectId }),
  body: z.object({
    // Omit jobId entirely -> generic ATS ruleset instead of a job-specific one.
    jobId: objectId.optional(),
  }),
});

const listResumesSchema = z.object({
  query: z.object({
    cursor: cursor.optional(),
  }),
});

// The routes that take only the resume's id: read, delete, review.
const resumeIdSchema = z.object({ params: z.object({ resumeId: objectId }) });

module.exports = { createManualResumeSchema, updateResumeSchema, requestAtsScoreSchema, listResumesSchema, resumeIdSchema };

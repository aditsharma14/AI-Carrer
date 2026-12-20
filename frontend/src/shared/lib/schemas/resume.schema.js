import * as z from 'zod/mini';

// Shape for the manual Resume Builder form. Uploaded/parsed resumes (via the
// AI Resume Parser) produce the same shape server-side, so the builder and
// the parser converge on one structured resume format.
export const experienceEntrySchema = z.object({
  title: z.string().check(z.minLength(1, 'Required')),
  company: z.string().check(z.minLength(1, 'Required')),
  startDate: z.string().check(z.minLength(1, 'Required')),
  endDate: z.optional(z.string()),
  description: z.optional(z.string()),
});

export const educationEntrySchema = z.object({
  school: z.string().check(z.minLength(1, 'Required')),
  degree: z.string().check(z.minLength(1, 'Required')),
  year: z.optional(z.string()),
});

export const resumeBuilderSchema = z.object({
  title: z
    .string()
    .check(z.minLength(1, 'Give this resume a name'), z.maxLength(160, 'At most 160 characters')),
  summary: z.optional(z.string().check(z.maxLength(600))),
  skills: z.optional(z.string()), // comma-separated in the form, split on submit
  experience: z._default(z.array(experienceEntrySchema), []),
  education: z._default(z.array(educationEntrySchema), []),
});

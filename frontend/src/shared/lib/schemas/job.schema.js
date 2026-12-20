import * as z from 'zod/mini';

// Shape for the recruiter's job posting form. Structured requirements
// (skills, seniority) are extracted from `description` by the backend's job
// requirement-extraction step — the form only collects what a human types.
export const jobPostingSchema = z.object({
  title: z
    .string()
    .check(z.minLength(2, 'At least 2 characters'), z.maxLength(120, 'At most 120 characters')),
  location: z.optional(z.string().check(z.maxLength(120))),
  employmentType: z._default(
    z.enum(['full_time', 'part_time', 'contract', 'internship']),
    'full_time'
  ),
  description: z
    .string()
    .check(z.minLength(20, 'At least 20 characters'), z.maxLength(8000, 'At most 8000 characters')),
  status: z._default(z.enum(['draft', 'open', 'closed']), 'draft'),
});

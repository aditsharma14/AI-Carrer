import { z } from 'zod';

// Shape for the recruiter's job posting form. Structured requirements
// (skills, seniority) are extracted from `description` by the backend's job
// requirement-extraction step — the form only collects what a human types.
export const jobPostingSchema = z.object({
  title: z.string().min(2, 'At least 2 characters').max(120, 'At most 120 characters'),
  location: z.string().max(120).optional(),
  employmentType: z.enum(['full_time', 'part_time', 'contract', 'internship']).default('full_time'),
  description: z.string().min(20, 'At least 20 characters').max(8000, 'At most 8000 characters'),
  status: z.enum(['draft', 'open', 'closed']).default('draft'),
});

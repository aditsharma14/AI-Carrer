const { z } = require('zod');

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'must be an id');

const searchCandidatesSchema = z.object({
  query: z.object({
    q: z.string().trim().min(2).max(300),
    jobId: objectId.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
});

module.exports = { searchCandidatesSchema };

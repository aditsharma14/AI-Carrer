const { z } = require('zod');

const { objectId, cursor } = require('../../lib/validators');

const searchCandidatesSchema = z.object({
  query: z.object({
    q: z.string().trim().min(2).max(300),
    jobId: objectId.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
});

const jobIdSchema = z.object({ params: z.object({ jobId: objectId }) });
const listMatchesSchema = z.object({ query: z.object({ cursor: cursor.optional(), search: z.string().max(200).optional() }) });
// jobId is optional here because the service answers a missing one with its own 400 ("jobId is required to view a candidate").
const candidateDetailSchema = z.object({ params: z.object({ candidateId: objectId }), query: z.object({ jobId: objectId.optional() }) });
const candidateSummarySchema = z.object({ params: z.object({ jobId: objectId, candidateId: objectId }) });

module.exports = { searchCandidatesSchema, jobIdSchema, listMatchesSchema, candidateDetailSchema, candidateSummarySchema };

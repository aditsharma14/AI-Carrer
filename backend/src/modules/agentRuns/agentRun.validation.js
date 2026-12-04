const { z } = require('zod');

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'must be an id');

const runParams = z.object({ runId: objectId });
const getRunSchema = z.object({ params: runParams });
const decisionSchema = z.object({ params: runParams, body: z.object({ decision: z.enum(['approve', 'reject']) }) });

module.exports = { getRunSchema, decisionSchema };

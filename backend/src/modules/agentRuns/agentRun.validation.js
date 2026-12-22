const { z } = require('zod');

const { objectId } = require('../../lib/validators');

const runParams = z.object({ runId: objectId });
const getRunSchema = z.object({ params: runParams });
const decisionSchema = z.object({ params: runParams, body: z.object({ decision: z.enum(['approve', 'reject']) }) });

module.exports = { getRunSchema, decisionSchema };

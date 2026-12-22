const { z } = require('zod');
const { objectId } = require('../../lib/validators');

const aiJobIdSchema = z.object({ params: z.object({ jobId: objectId }) });

module.exports = { aiJobIdSchema };

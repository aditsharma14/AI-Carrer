const { z } = require('zod');
const { objectId, cursor } = require('../../lib/validators');

const listMyApplicationsSchema = z.object({
  query: z.object({
    cursor: cursor.optional(),
  }),
});

const applicationIdSchema = z.object({ params: z.object({ applicationId: objectId }) });

module.exports = { listMyApplicationsSchema, applicationIdSchema };

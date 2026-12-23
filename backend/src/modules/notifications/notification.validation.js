const { z } = require('zod');
const { objectId, cursor } = require('../../lib/validators');

const listNotificationsSchema = z.object({ query: z.object({ cursor: cursor.optional() }) });
const notificationIdSchema = z.object({ params: z.object({ notificationId: objectId }) });

module.exports = { listNotificationsSchema, notificationIdSchema };

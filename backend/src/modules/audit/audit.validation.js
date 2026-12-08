const { z } = require('zod');

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
// What audit.service.record() writes: lower-case words joined by dots and underscores ('member.invited').
const ACTION = /^[a-z][a-z0-9_.]{0,63}$/;

const listAuditLogSchema = z.object({
  query: z.object({
    cursor: z.string().max(400).optional(),
    actor: z.string().regex(OBJECT_ID, 'actor must be a user id').optional(),
    action: z.string().regex(ACTION, 'action must look like member.invited').optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
});

module.exports = { listAuditLogSchema };

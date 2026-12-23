const { z } = require('zod');
const { objectId } = require('../../lib/validators');

const inviteMemberSchema = z.object({
  body: z.object({
    email: z.string().email(),
    role: z.enum(['org_admin', 'recruiter', 'hiring_manager', 'interviewer']),
  }),
});

const inviteIdSchema = z.object({ params: z.object({ inviteId: objectId }) });

module.exports = { inviteMemberSchema, inviteIdSchema };

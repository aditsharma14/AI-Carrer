const { z } = require('zod');
const { objectId } = require('../../lib/validators');

// bcrypt only reads the first 72 BYTES of a password and silently ignores the rest, so a
// longer one would be accepted and then not fully checked (SEC-06). Refuse it, plainly.
// Bytes, not characters: a character outside ASCII takes two to four.
const MAX_PASSWORD_BYTES = 72;
const newPassword = z
  .string()
  .min(8)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= MAX_PASSWORD_BYTES, {
    message: `Password must be at most ${MAX_PASSWORD_BYTES} bytes (the limit of the hashing algorithm; characters outside plain English letters take more than one byte)`,
  });

// Every route's exact accepted shape, in one place. validate.middleware.js
// runs these before the controller — by the time a controller function
// runs, it can trust req.body matches this shape exactly.

const signupSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(120),
    email: z.string().email(),
    password: newPassword,
    organizationName: z.string().min(1).max(160),
    // 'org_admin' = "I'm starting a new company's hiring account."
    // 'seeker' = "I'm here for myself, as a job seeker."
    role: z.enum(['org_admin', 'seeker']),
    // The single-use link from an invitation email (ADR 0037); optional.
    inviteToken: z.string().max(200).optional(),
  }),
});

const loginSchema = z.object({
  body: z.object({
    email: z.string().email(),
    password: z.string().min(1),
  }),
});

const updateProfileSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(120),
    email: z.string().email(),
  }),
});

const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(1),
    newPassword,
  }),
});

const updateOrgSettingsSchema = z.object({
  body: z.object({
    name: z.string().min(1).max(160).optional(),
    settings: z.object({ allowSeekerSelfSignup: z.boolean() }).partial().optional(),
  }),
});

const removeMemberSchema = z.object({ params: z.object({ membershipId: objectId }) });
// The roles a person on the team can hold; 'seeker' belongs to a job seeker's own account, not to an organization's team.
const changeMemberRoleSchema = z.object({
  params: z.object({ membershipId: objectId }),
  body: z.object({ role: z.enum(['org_admin', 'recruiter', 'hiring_manager', 'interviewer']) }),
});

module.exports = {
  removeMemberSchema,
  changeMemberRoleSchema,
  MAX_PASSWORD_BYTES,
  signupSchema,
  loginSchema,
  updateProfileSchema,
  changePasswordSchema,
  updateOrgSettingsSchema,
};

const { z } = require('zod');
const { MAX_PASSWORD_BYTES } = require('./identity.validation');

const newPassword = z
  .string()
  .min(8)
  .refine((v) => Buffer.byteLength(v, 'utf8') <= MAX_PASSWORD_BYTES, { message: `Password must be at most ${MAX_PASSWORD_BYTES} bytes` });

const forgotPasswordSchema = z.object({ body: z.object({ email: z.string().email() }) });
const resetPasswordSchema = z.object({ body: z.object({ token: z.string().min(10).max(200), password: newPassword }) });
const verifyEmailSchema = z.object({ body: z.object({ token: z.string().min(10).max(200) }) });
const exportAccountSchema = z.object({ body: z.object({ password: z.string().min(1) }) });
// Deleting needs the password AND the word DELETE, so one stray request cannot do it.
const deleteAccountSchema = z.object({ body: z.object({ password: z.string().min(1), confirm: z.literal('DELETE') }) });

// Changing the sign-in address: the current password again, and the new address. The link that confirms it carries a token.
const requestEmailChangeSchema = z.object({ body: z.object({ newEmail: z.string().email().max(254), currentPassword: z.string().min(1) }) });
const confirmEmailChangeSchema = verifyEmailSchema;

module.exports = { requestEmailChangeSchema, confirmEmailChangeSchema, forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema, exportAccountSchema, deleteAccountSchema };

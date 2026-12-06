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

module.exports = { forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema, exportAccountSchema, deleteAccountSchema };

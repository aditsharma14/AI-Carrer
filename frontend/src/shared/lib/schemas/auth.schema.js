import { z } from 'zod';

// Mirrors backend/src/modules/identity/identity.validation.js so the same
// shape is rejected client-side before a request is ever sent.
export const loginSchema = z.object({
  email: z.string().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

export const signupSchema = z.object({
  name: z.string().min(1, 'Name is required').max(120),
  email: z.string().email('Enter a valid email'),
  password: z.string().min(8, 'At least 8 characters'),
  organizationName: z
    .string()
    .min(1, 'Organization name is required')
    .max(160, 'At most 160 characters'),
  role: z.enum(['org_admin', 'seeker']),
});

// Password reset (AUTH-01). The same length rules as signup and change-password: 8 characters, 72 bytes.
const newPassword = z
  .string()
  .min(8, 'At least 8 characters')
  .refine(
    (value) => new TextEncoder().encode(value).length <= 72,
    'At most 72 bytes (some characters count as more than one)'
  );

export const forgotPasswordSchema = z.object({
  email: z.string().email('Enter a valid email'),
});

export const resetPasswordSchema = z
  .object({ password: newPassword, confirmPassword: z.string().min(1, 'Required') })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ['confirmPassword'],
  });

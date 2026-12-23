import * as z from 'zod/mini';

// zod/mini, not the full zod: same validation, about 25 kB less JavaScript for every visitor (ADR 0029). Its schemas are built from
// functions (z.string().check(z.minLength(1))) instead of chained methods.

// Mirrors backend/src/modules/identity/identity.validation.js so the same
// shape is rejected client-side before a request is ever sent.
export const loginSchema = z.object({
  email: z.email('Enter a valid email'),
  password: z.string().check(z.minLength(1, 'Password is required')),
});

export const signupSchema = z.object({
  name: z.string().check(z.minLength(1, 'Name is required'), z.maxLength(120)),
  email: z.email('Enter a valid email'),
  password: z.string().check(z.minLength(8, 'At least 8 characters')),
  organizationName: z
    .string()
    .check(
      z.minLength(1, 'Organization name is required'),
      z.maxLength(160, 'At most 160 characters')
    ),
  role: z.enum(['org_admin', 'seeker']),
  // The single-use token from an invitation link (ADR 0037); the page adds it from the address, the form has no field for it.
  inviteToken: z.optional(z.string().check(z.maxLength(200))),
});

// Password reset (AUTH-01). The same length rules as signup and change-password: 8 characters, 72 bytes.
const newPassword = z.string().check(
  z.minLength(8, 'At least 8 characters'),
  z.refine(
    (value) => new TextEncoder().encode(value).length <= 72,
    'At most 72 bytes (some characters count as more than one)'
  )
);

export const forgotPasswordSchema = z.object({
  email: z.email('Enter a valid email'),
});

export const resetPasswordSchema = z
  .object({ password: newPassword, confirmPassword: z.string().check(z.minLength(1, 'Required')) })
  .check(
    z.refine((data) => data.password === data.confirmPassword, {
      message: "Passwords don't match",
      path: ['confirmPassword'],
    })
  );

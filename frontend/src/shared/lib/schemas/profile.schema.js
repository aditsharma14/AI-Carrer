import * as z from 'zod/mini';

export const profileSchema = z.object({
  name: z.string().check(z.minLength(1, 'Name is required'), z.maxLength(120)),
});

// Changing the sign-in address (P2-15): the new address and the current password. The old address stays active until the link sent to the new one is opened.
export const changeEmailSchema = z.object({
  newEmail: z.email('Enter a valid email'),
  currentPassword: z.string().check(z.minLength(1, 'Enter your password')),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().check(z.minLength(1, 'Required')),
    newPassword: z.string().check(
      z.minLength(8, 'At least 8 characters'),
      z.refine(
        (value) => new TextEncoder().encode(value).length <= 72,
        'At most 72 bytes (some characters count as more than one)'
      )
    ),
    confirmPassword: z.string().check(z.minLength(1, 'Required')),
  })
  .check(
    z.refine((data) => data.newPassword === data.confirmPassword, {
      message: "Passwords don't match",
      path: ['confirmPassword'],
    })
  );

// Account export and deletion (DATA-02): the password again, and for deletion the word DELETE.
export const exportAccountSchema = z.object({
  password: z.string().check(z.minLength(1, 'Enter your password')),
});
export const deleteAccountSchema = z.object({
  password: z.string().check(z.minLength(1, 'Enter your password')),
  confirm: z.literal('DELETE', { message: 'Type DELETE to confirm' }),
});

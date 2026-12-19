import { z } from 'zod';

export const profileSchema = z.object({
  name: z.string().min(1, 'Name is required').max(120),
  email: z.string().email('Enter a valid email'),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Required'),
    newPassword: z
      .string()
      .min(8, 'At least 8 characters')
      .refine(
        (value) => new TextEncoder().encode(value).length <= 72,
        'At most 72 bytes (some characters count as more than one)'
      ),
    confirmPassword: z.string().min(1, 'Required'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords don't match",
    path: ['confirmPassword'],
  });

// Account export and deletion (DATA-02): the password again, and for deletion the word DELETE.
export const exportAccountSchema = z.object({ password: z.string().min(1, 'Enter your password') });
export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Enter your password'),
  confirm: z.literal('DELETE', { message: 'Type DELETE to confirm' }),
});

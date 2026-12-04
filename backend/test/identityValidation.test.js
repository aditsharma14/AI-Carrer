import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { signupSchema, changePasswordSchema, MAX_PASSWORD_BYTES } = require('../src/modules/identity/identity.validation');

// SEC-06: bcrypt reads only the first 72 BYTES of a password, so longer ones are refused.
const signup = (password) => signupSchema.safeParse({ body: { name: 'A', email: 'a@b.co', password, organizationName: 'O', role: 'seeker' } });
const change = (newPassword) => changePasswordSchema.safeParse({ body: { currentPassword: 'x', newPassword } });

describe('password length', () => {
  it('72 bytes is accepted, 73 is not, with a message that says bytes', () => {
    expect(MAX_PASSWORD_BYTES).toBe(72);
    expect(signup('a'.repeat(72)).success).toBe(true);
    const tooLong = signup('a'.repeat(73));
    expect(tooLong.success).toBe(false);
    expect(tooLong.error.issues[0].message).toMatch(/72 bytes/);
  });

  it('counts bytes, not characters', () => {
    expect(signup('é'.repeat(36)).success).toBe(true); // 36 chars, 72 bytes
    expect(signup('é'.repeat(37)).success).toBe(false); // 37 chars, 74 bytes
    expect(signup('😀'.repeat(19)).success).toBe(false); // 19 chars, 76 bytes
  });

  it('the minimum is still 8, and a new password is capped the same way', () => {
    expect(signup('short').success).toBe(false);
    expect(change('a'.repeat(73)).success).toBe(false);
    expect(change('a'.repeat(72)).success).toBe(true);
  });
});

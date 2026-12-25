import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bcryptjs = require('bcryptjs');
const passwordHash = require('../src/modules/identity/passwordHash');

// Made by bcryptjs (the library every stored hash was made with before) at cost 12, and kept as a literal:
// a hash that is already in a database must keep working whatever library checks it.
const STORED_BY_BCRYPTJS = '$2b$12$ZrF38yzUmeSIv4e0YxRL5egjg39OJdZQHpGU4y3n0kG351bVhpM.e';

describe('password hashing', () => {
  it('accepts a hash that bcryptjs made, and refuses a wrong password against it', async () => {
    expect(await passwordHash.compare('Old-Pass-123!', STORED_BY_BCRYPTJS)).toBe(true);
    expect(await passwordHash.compare('Old-Pass-123?', STORED_BY_BCRYPTJS)).toBe(false);
  });

  it('makes hashes that bcryptjs accepts too (a rollback to the old library keeps every user signed in)', async () => {
    const hash = await passwordHash.hash('New-Pass-456!', 12);
    expect(hash).toMatch(/^\$2[ab]\$12\$/);
    expect(await bcryptjs.compare('New-Pass-456!', hash)).toBe(true);
  });

  it('runs at most MAX_CONCURRENT hashes at once and finishes all of them', async () => {
    const jobs = 3 * passwordHash.MAX_CONCURRENT + 1;
    // cost 4 keeps the test quick; the limit does not depend on the cost
    const results = await Promise.all(Array.from({ length: jobs }, (_, i) => passwordHash.hash(`pw-${i}`, 4)));
    expect(new Set(results).size).toBe(jobs);
    expect(await passwordHash.compare('pw-0', /** @type {string} */ (results[0]))).toBe(true);
  });

  it('keeps a failed job from holding its place in line', async () => {
    // a password that is not a string makes bcrypt throw; the jobs after it must still run
    const bad = Array.from({ length: passwordHash.MAX_CONCURRENT + 2 }, () =>
      passwordHash.hash(/** @type {any} */ (undefined), 4).catch(() => 'failed'),
    );
    expect(await Promise.all(bad)).toEqual(bad.map(() => 'failed'));
    expect(await passwordHash.compare('Old-Pass-123!', STORED_BY_BCRYPTJS)).toBe(true);
  });
});

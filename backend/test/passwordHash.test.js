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

describe('password hashing: the waiting line is capped', () => {
  it('refuses the job past the cap with 503 BUSY and Retry-After, then recovers once the line has drained', async () => {
    process.env.PASSWORD_HASH_CONCURRENCY = '1';
    process.env.PASSWORD_HASH_QUEUE = '2';
    try {
      const modulePath = require.resolve('../src/modules/identity/passwordHash');
      delete require.cache[modulePath]; // a fresh copy reads the two limits above
      const small = require(modulePath);
      // 1 running + 2 waiting fit; the next 3 are refused at once
      const jobs = Array.from({ length: 6 }, (_, i) => small.hash(`pw-${i}`, 10).then((value) => ({ value }), (error) => ({ error })));
      const results = await Promise.all(jobs);
      const refused = results.filter((r) => 'error' in r);
      expect(results.filter((r) => 'value' in r)).toHaveLength(3);
      expect(refused).toHaveLength(3);
      for (const r of refused) {
        expect(r.error).toMatchObject({ statusCode: 503, code: 'BUSY', retryAfterSeconds: 3 });
      }
      // the line is empty again: new work goes through, and a full line leaves nothing stuck behind it
      expect(await small.compare('pw-0', /** @type {any} */ (results[0]).value)).toBe(true);
    } finally {
      delete process.env.PASSWORD_HASH_CONCURRENCY;
      delete process.env.PASSWORD_HASH_QUEUE;
    }
  });
});

describe('password hashing: places kept for devices that have signed in before', () => {
  it('strangers fill all but the reserved places, returning devices may use the rest and are served first', async () => {
    process.env.PASSWORD_HASH_CONCURRENCY = '1';
    process.env.PASSWORD_HASH_QUEUE = '4';
    process.env.PASSWORD_HASH_RESERVED = '2';
    try {
      const modulePath = require.resolve('../src/modules/identity/passwordHash');
      delete require.cache[modulePath];
      const small = require(modulePath);
      const stored = STORED_BY_BCRYPTJS; // cost 12: each check takes long enough for the line to build up
      /** @type {string[]} */
      const finished = [];
      const run = (/** @type {string} */ name, /** @type {boolean} */ returning) =>
        small.compare('Old-Pass-123!', stored, { returning }).then(() => (finished.push(name), 'served'), (/** @type {any} */ error) => error.code);
      const outcomes = await Promise.all([
        run('running', false), // takes the one running place
        run('s1', false), run('s2', false), // strangers: 2 of the 4 waiting places
        run('s3', false), run('s4', false), // a stranger may not take the 2 reserved places
        run('r1', true), run('r2', true), // returning devices may
        run('r3', true), // the line is full
      ]);
      expect(outcomes).toEqual(['served', 'served', 'served', 'BUSY', 'BUSY', 'served', 'served', 'BUSY']);
      // r1 and r2 queued after s1 and s2, and still finished before them
      expect(finished).toEqual(['running', 'r1', 'r2', 's1', 's2']);
    } finally {
      delete process.env.PASSWORD_HASH_CONCURRENCY;
      delete process.env.PASSWORD_HASH_QUEUE;
      delete process.env.PASSWORD_HASH_RESERVED;
    }
  });
});

describe('a client that has left', () => {
  it('gets no hash: one that is gone on arrival is refused before anything is started', async () => {
    await expect(passwordHash.compare('Old-Pass-123!', STORED_BY_BCRYPTJS, { gone: () => true })).rejects.toMatchObject({ code: 'CLIENT_GONE' });
    await expect(passwordHash.hash('New-Pass-456!', 12, { gone: () => true })).rejects.toMatchObject({ code: 'CLIENT_GONE' });
  });

  it('one that leaves while waiting in the line is dropped when its turn comes, and the line moves on', async () => {
    let left = false;
    const jobs = Array.from({ length: passwordHash.MAX_CONCURRENT + 3 }, (_, i) =>
      passwordHash.compare('Old-Pass-123!', STORED_BY_BCRYPTJS, { gone: i >= passwordHash.MAX_CONCURRENT ? () => left : () => false }).then(
        (ok) => ({ ok }),
        (error) => ({ error: error.code }),
      ),
    );
    left = true; // the three that were waiting are gone before they get a place
    const results = await Promise.all(jobs);
    expect(results.slice(0, passwordHash.MAX_CONCURRENT).every((r) => r.ok === true)).toBe(true);
    expect(results.slice(passwordHash.MAX_CONCURRENT)).toEqual([{ error: 'CLIENT_GONE' }, { error: 'CLIENT_GONE' }, { error: 'CLIENT_GONE' }]);
    expect(await passwordHash.compare('Old-Pass-123!', STORED_BY_BCRYPTJS)).toBe(true); // the line still works
  });
});

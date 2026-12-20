import { describe, it, expect } from 'vitest';
import { loginSchema, signupSchema, resetPasswordSchema } from './schemas/auth.schema';
import { resolveTheme, nextPreference } from '../theme/theme';
import { messageFor, MESSAGES } from '../api/errorMessages';

// Seeded property tests (no dependency). A failure names the seed and the input, so it replays exactly.
/** @param {number} seed @returns {() => number} */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PIECES = [
  'a',
  'Z',
  '0',
  ' ',
  '\n',
  '\t',
  '@',
  '.',
  '-',
  '_',
  'é',
  '😀',
  '\u0000',
  '\ud800',
  '‮',
  '"',
  "'",
  '<',
  '>',
  '\\',
  'x'.repeat(200),
];
/** @param {() => number} r @param {number} [max] */
function text(r, max = 40) {
  return Array.from(
    { length: Math.floor(r() * max) },
    () => PIECES[Math.floor(r() * PIECES.length)]
  ).join('');
}
/** @param {() => number} r @returns {any} */
function anything(r) {
  const pick = [
    null,
    undefined,
    0,
    1.5,
    NaN,
    true,
    {},
    [],
    [1],
    () => 1,
    text(r),
    { email: text(r), password: text(r) },
    { code: text(r), status: Math.floor(r() * 700), message: text(r) },
  ];
  return pick[Math.floor(r() * pick.length)];
}
/** @param {number} runs @param {(r: () => number) => void} check @param {number} [seed] */
function forAll(runs, check, seed = 20261221) {
  for (let i = 0; i < runs; i++) {
    const r = rng(seed + i);
    try {
      check(r);
    } catch (err) {
      /** @type {any} */ (err).message =
        `property failed (seed ${seed + i}): ${/** @type {any} */ (err).message}`;
      throw err;
    }
  }
}

describe('form schemas', () => {
  it('never throw, whatever they are given', () => {
    forAll(500, (/** @type {() => number} */ r) => {
      for (const schema of [loginSchema, signupSchema, resetPasswordSchema]) {
        const out = schema.safeParse(anything(r));
        expect(typeof out.success).toBe('boolean');
      }
    });
  });
  it('accept every well-formed signup and reject a password under 8 characters', () => {
    forAll(300, (/** @type {() => number} */ r) => {
      const word = () => 'abcdefghij'.slice(0, 1 + Math.floor(r() * 9));
      const base = {
        name: word(),
        email: `${word()}@${word()}.com`,
        organizationName: word(),
        role: r() < 0.5 ? 'seeker' : 'org_admin',
      };
      const longPassword = 'p'.repeat(8 + Math.floor(r() * 30));
      const shortPassword = 'p'.repeat(Math.floor(r() * 8));
      expect(signupSchema.safeParse({ ...base, password: longPassword }).success).toBe(true);
      expect(signupSchema.safeParse({ ...base, password: shortPassword }).success).toBe(false);
    });
  });
  it('reset: a password over 72 bytes is rejected however it is spelled', () => {
    forAll(200, (/** @type {() => number} */ r) => {
      const password = text(r, 120);
      const bytes = new TextEncoder().encode(password).length;
      const ok = resetPasswordSchema.safeParse({ password, confirmPassword: password }).success;
      if (bytes > 72 || password.length < 8) expect(ok).toBe(false);
      else expect(ok).toBe(true);
    });
  });
});

describe('theme', () => {
  it('always resolves to light or dark, and follows the system only for "system"', () => {
    forAll(300, (/** @type {() => number} */ r) => {
      const preference = ['light', 'dark', 'system', text(r, 6)][Math.floor(r() * 4)];
      const dark = r() < 0.5;
      const out = resolveTheme(preference, dark);
      expect(['light', 'dark']).toContain(out);
      if (preference === 'light' || preference === 'dark') expect(out).toBe(preference);
      else expect(out).toBe(dark ? 'dark' : 'light');
    });
  });
  it('cycles through the three choices and comes back', () => {
    for (const start of ['light', 'dark', 'system']) {
      const seen = new Set([start]);
      let p = start;
      for (let i = 0; i < 3; i++) {
        p = nextPreference(p);
        seen.add(p);
      }
      expect(p).toBe(start);
      expect(seen.size).toBe(3);
    }
  });
});

describe('error messages', () => {
  it('always give a non-empty string, and never show the text of a 5xx', () => {
    forAll(500, (/** @type {() => number} */ r) => {
      const error = anything(r);
      const out = messageFor(error);
      expect(typeof out).toBe('string');
      expect(out.length).toBeGreaterThan(0);
      if (
        error &&
        typeof error === 'object' &&
        error.status >= 500 &&
        !(/** @type {any} */ (MESSAGES)[error.code])
      )
        expect(out).toBe(MESSAGES.UNKNOWN);
    });
  });
});

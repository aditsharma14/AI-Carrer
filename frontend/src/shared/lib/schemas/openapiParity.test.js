// Phase 5a, Zod parity: the frontend form schemas must agree with the request bodies in docs/openapi.json (which is generated from the
// backend's validation schemas). For each pair: a body the API accepts is accepted by the form, and a body the API would refuse for a
// missing field, a string that is too short or too long, or a value outside an enum is refused by the form before a request is sent.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { cwd } from 'node:process';
import {
  loginSchema,
  signupSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from './auth.schema';
import { jobPostingSchema } from './job.schema';
import {
  profileSchema,
  changeEmailSchema,
  changePasswordSchema,
  exportAccountSchema,
  deleteAccountSchema,
} from './profile.schema';
import { resumeBuilderSchema } from './resume.schema';

const spec = JSON.parse(fs.readFileSync(path.resolve(cwd(), '../docs/openapi.json'), 'utf8'));

const bodyOf = (/** @type {any} */ operationId) => {
  for (const methods of Object.values(spec.paths)) {
    for (const op of Object.values(methods))
      if (op.operationId === operationId) return op.requestBody.content['application/json'].schema;
  }
  throw new Error(`no operation ${operationId} in docs/openapi.json`);
};

// What the form has that the API does not (or the other way round), with the reason. Everything else must match.
const PAIRS = [
  { name: 'login', schema: loginSchema, op: 'postAuthLogin' },
  { name: 'signup', schema: signupSchema, op: 'postAuthSignup' },
  { name: 'forgot password', schema: forgotPasswordSchema, op: 'postAuthForgotPassword' },
  // The reset link carries the token, not the form; the form adds the confirmation field.
  {
    name: 'reset password',
    schema: resetPasswordSchema,
    op: 'postAuthResetPassword',
    apiOnly: ['token'],
    formOnly: { confirmPassword: 'longenough1' },
    mirror: { confirmPassword: 'password' },
  },
  { name: 'job posting', schema: jobPostingSchema, op: 'postJobs' },
  { name: 'profile', schema: profileSchema, op: 'patchUsersMe' },
  { name: 'change email', schema: changeEmailSchema, op: 'postUsersMeEmail' },
  // The API names its fields currentPassword/newPassword; the form adds the confirmation field.
  {
    name: 'change password',
    schema: changePasswordSchema,
    op: 'postUsersMePassword',
    formOnly: { confirmPassword: 'longenough1' },
    mirror: { confirmPassword: 'newPassword' },
  },
  { name: 'export account', schema: exportAccountSchema, op: 'postUsersMeExport' },
  { name: 'delete account', schema: deleteAccountSchema, op: 'deleteUsersMe' },
  // The builder keeps skills as one comma-separated string and splits it on submit; experience and education entries are checked below.
  { name: 'resume builder', schema: resumeBuilderSchema, op: 'postResumes', apiOnly: ['skills'] },
];

function sample(/** @type {any} */ prop) {
  if (prop.const !== undefined) return prop.const;
  if (prop.enum) return prop.enum[0];
  if (prop.type === 'array') return [];
  if (prop.type === 'boolean') return true;
  if (prop.type === 'object') return {};
  if (prop.type === 'integer' || prop.type === 'number') return prop.minimum ?? 1;
  if (prop.format === 'email') return 'person@example.com';
  return 'a'.repeat(Math.max(prop.minLength ?? 1, 1));
}

function validBody(/** @type {any} */ pair) {
  const api = bodyOf(pair.op);
  const body = {};
  for (const [key, prop] of Object.entries(api.properties))
    if (!(pair.apiOnly || []).includes(key)) /** @type {any} */ (body)[key] = sample(prop);
  Object.assign(body, pair.formOnly || {});
  return body;
}

// A form field that repeats another one has to repeat it for the body to be valid.
const withMirrors = (/** @type {any} */ pair, /** @type {any} */ body) => {
  const out = { ...body };
  for (const [field, of] of Object.entries(pair.mirror || {})) out[field] = out[of];
  return out;
};

describe.each(PAIRS)('form schema parity with the API: $name', (pair) => {
  const api = bodyOf(pair.op);
  const accepts = (/** @type {any} */ body) =>
    pair.schema.safeParse(withMirrors(pair, body)).success;
  const fields = Object.entries(api.properties).filter(
    ([key]) => !(pair.apiOnly || []).includes(key)
  );

  it('accepts a body the API accepts', () => {
    expect(pair.schema.safeParse(withMirrors(pair, validBody(pair))).error?.issues ?? []).toEqual(
      []
    );
  });

  it.each(
    (api.required || []).filter((/** @type {any} */ key) => !(pair.apiOnly || []).includes(key))
  )('refuses a body without required field %s', (/** @type {any[]} */ ...args) => {
    const key = args[0];
    const body = validBody(pair);
    delete (/** @type {any} */ (body)[key]);
    expect(accepts(body)).toBe(false);
  });

  it.each(
    fields
      .filter(([, prop]) => prop.type === 'string' && prop.maxLength)
      .map(([key, prop]) => [key, prop.maxLength])
  )('refuses %s longer than the API allows (%i)', (key, max) => {
    expect(accepts({ ...validBody(pair), [key]: 'a'.repeat(max + 1) })).toBe(false);
  });

  it.each(
    fields
      .filter(([, prop]) => prop.type === 'string' && prop.minLength && !prop.format)
      .map(([key, prop]) => [key, prop.minLength])
  )('refuses %s shorter than the API allows (%i)', (key, min) => {
    expect(accepts({ ...validBody(pair), [key]: 'a'.repeat(min - 1) })).toBe(false);
  });

  it.each(fields.filter(([, prop]) => prop.enum).map(([key]) => [key]))(
    'refuses a value of %s outside the enum',
    (key) => {
      expect(accepts({ ...validBody(pair), [key]: 'not-one-of-them' })).toBe(false);
    }
  );
});

describe('resume builder entries match the API entry shape', () => {
  const api = bodyOf('postResumes').properties;
  it('experience: the entry fields the API requires are required by the form', () => {
    const required = api.experience.items.required || [];
    const entry = { title: 'Engineer', company: 'Acme', startDate: '2020-01' };
    expect(resumeBuilderSchema.safeParse({ title: 'CV', experience: [entry] }).success).toBe(true);
    for (const key of required)
      expect(
        resumeBuilderSchema.safeParse({ title: 'CV', experience: [{ ...entry, [key]: '' }] })
          .success,
        key
      ).toBe(false);
  });
  it('education: the entry fields the API requires are required by the form', () => {
    const required = api.education.items.required || [];
    const entry = { school: 'State U', degree: 'BSc' };
    expect(resumeBuilderSchema.safeParse({ title: 'CV', education: [entry] }).success).toBe(true);
    for (const key of required)
      expect(
        resumeBuilderSchema.safeParse({ title: 'CV', education: [{ ...entry, [key]: '' }] })
          .success,
        key
      ).toBe(false);
  });
});

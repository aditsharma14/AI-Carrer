import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cwd } from 'node:process';

// The request contract: what the API's own validators accept, taken from docs/openapi.json (which backend/test/apiContract.test.js proves is generated from the
// same Zod schemas the routes run). Every request any frontend test sends is checked against it, so a page can no longer send something the real API
// rejects (P2-01: `status=` is not in the enum, and the Jobs list answered 400 while every mocked test passed).

const spec = JSON.parse(readFileSync(resolve(cwd(), '../docs/openapi.json'), 'utf8'));

/** @type {{ re: RegExp, path: string }[]} */
const templates = Object.keys(spec.paths).map((path) => ({
  path,
  re: new RegExp('^' + path.replace(/\{[^}]+\}/g, '[^/]+') + '$'),
}));

/** The most specific template first: a literal segment beats a `{param}`. @param {string} pathname */
function findTemplate(pathname) {
  const hits = templates.filter((t) => t.re.test(pathname));
  hits.sort((a, b) => a.path.split('{').length - b.path.split('{').length);
  return hits[0];
}

/** @param {any} schema @param {unknown} value @param {string} where @returns {string[]} */
export function checkValue(schema, value, where) {
  if (!schema) return [];
  const out = [];
  if (schema.type === 'integer' || schema.type === 'number') {
    const n = typeof value === 'string' ? Number(value) : value;
    if (
      typeof n !== 'number' ||
      Number.isNaN(n) ||
      (schema.type === 'integer' && !Number.isInteger(n))
    )
      return [`${where}: ${JSON.stringify(value)} is not a ${schema.type}`];
    if (schema.minimum !== undefined && n < schema.minimum)
      out.push(`${where}: ${n} is below ${schema.minimum}`);
    if (schema.maximum !== undefined && n > schema.maximum)
      out.push(`${where}: ${n} is above ${schema.maximum}`);
    return out;
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') return [`${where}: expected a string`];
    if (schema.enum && !schema.enum.includes(value))
      out.push(`${where}: ${JSON.stringify(value)} is not one of ${schema.enum.join('|')}`);
    if (schema.minLength !== undefined && value.length < schema.minLength)
      out.push(`${where}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength)
      out.push(`${where}: longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value))
      out.push(`${where}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
  }
  return out;
}

/** @param {any} schema @param {any} body @returns {string[]} */
function checkBody(schema, body) {
  if (!schema || schema.type !== 'object' || typeof body !== 'object' || body === null) return [];
  const out = [];
  for (const key of schema.required || [])
    if (body[key] === undefined) out.push(`body.${key}: required`);
  for (const [key, sub] of Object.entries(schema.properties || {}))
    if (body[key] !== undefined && body[key] !== null)
      out.push(...checkValue(sub, body[key], `body.${key}`));
  return out;
}

/**
 * Everything wrong with one request, as readable strings (an empty list means the real validators would accept it).
 * @param {string} method @param {string} url @param {string | null} bodyText
 */
export function violations(method, url, bodyText) {
  const u = new URL(url);
  const pathname = u.pathname.replace(/^\/api\/v1/, '');
  const t = findTemplate(pathname);
  const label = `${method} ${pathname}`;
  if (!t) return [`${label}: no such route in docs/openapi.json`];
  const op = spec.paths[t.path][method.toLowerCase()];
  if (!op) return [`${label}: route exists but not for ${method}`];
  const out = [];
  for (const p of op.parameters || []) {
    if (p.in !== 'query') continue;
    if (!u.searchParams.has(p.name)) {
      if (p.required) out.push(`${label}: query ${p.name} is required`);
      continue;
    }
    out.push(...checkValue(p.schema, u.searchParams.get(p.name), `query ${p.name}`));
  }
  const schema = op.requestBody?.content?.['application/json']?.schema;
  if (schema && bodyText) {
    try {
      out.push(...checkBody(schema, JSON.parse(bodyText)));
    } catch {
      /* not JSON: nothing to check */
    }
  }
  return out.map((v) => (v.startsWith(label) ? v : `${label} -> ${v}`));
}

/** Whether the current test said it sends a refused request on purpose (see setup.js). */
export const contractState = { allowed: false };

/** For a test that sends a request the API would refuse on purpose, to see how the page copes with the refusal. */
export const allowContractViolations = () => {
  contractState.allowed = true;
};

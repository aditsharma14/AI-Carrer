import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validate } = require('../src/lib/jsonSchema');
const { mintRunToken, verifyRunToken, RunTokenError } = require('../src/ai/agentCallback/runToken');
const env = require('../src/config/env');

// The dependency-free validator the AI service contracts are checked with. The agent contract (one input shape per agent) needs
// $ref, allOf, if/then and const; these tests pin what each does, including that a message never echoes a value.
const schema = {
  type: 'object',
  required: ['agent', 'input'],
  properties: { agent: { type: 'string', enum: ['a', 'b'] }, input: { type: 'object' } },
  $defs: {
    aInput: { type: 'object', additionalProperties: false, required: ['x'], properties: { x: { type: 'string', maxLength: 3 } } },
    bInput: { type: 'object', additionalProperties: false, required: ['y'], properties: { y: { type: 'number' } } },
  },
  allOf: [
    { if: { properties: { agent: { const: 'a' } } }, then: { properties: { input: { $ref: '#/$defs/aInput' } } } },
    { if: { properties: { agent: { const: 'b' } } }, then: { properties: { input: { $ref: '#/$defs/bInput' } } } },
  ],
};

describe('lib/jsonSchema: $ref, allOf, if/then and const', () => {
  it('applies the input shape of the agent named, and only that one', () => {
    expect(validate(schema, { agent: 'a', input: { x: 'ok' } })).toEqual([]);
    expect(validate(schema, { agent: 'b', input: { y: 1 } })).toEqual([]);
    expect(validate(schema, { agent: 'a', input: { y: 1 } }).length).toBeGreaterThan(0); // b's input for agent a
    expect(validate(schema, { agent: 'b', input: { x: 'ok' } }).length).toBeGreaterThan(0); // a's input for agent b
  });

  it('checks inside the referenced definition: lengths, types, unexpected fields', () => {
    const paths = (v) => validate(schema, v).map((e) => `${e.path}:${e.message}`);
    expect(paths({ agent: 'a', input: { x: 'toolong' } })).toEqual(['$.input.x:longer than 3']);
    expect(paths({ agent: 'b', input: { y: 'no' } })[0]).toContain('$.input.y');
    expect(paths({ agent: 'a', input: { x: 'ok', orgId: 'other' } })).toEqual(['$.input.orgId:unexpected field']);
  });

  it('a message never contains the value that failed', () => {
    const errors = validate(schema, { agent: 'a', input: { x: 'SECRET-VALUE-123' } });
    expect(JSON.stringify(errors)).not.toContain('SECRET');
  });

  it('const is exact', () => {
    expect(validate({ const: 'a' }, 'a')).toEqual([]);
    expect(validate({ const: 'a' }, 'b')).toHaveLength(1);
  });

  it('an unsupported $ref is a loud error, not a silent pass', () => {
    expect(() => validate({ $ref: 'http://elsewhere/x.json' }, {})).toThrow(/unsupported/);
    expect(() => validate({ $ref: '#/$defs/missing' }, {})).toThrow(/unsupported/);
  });
});

describe('the run token and its bindings', () => {
  env.aiService.secret ||= 'jsonschema-test-secret';
  const mint = (bindings) => mintRunToken({ runId: 'r1', orgId: 'o1', userId: 'u1', agent: 'hiring', bindings });

  it('carries bindings through a mint and a verify', () => {
    expect(verifyRunToken(mint({ candidateOrgId: 'org-C', resumeId: 'res-1' })).bnd).toEqual({ candidateOrgId: 'org-C', resumeId: 'res-1' });
  });

  it('has no bnd claim when there are none', () => {
    expect('bnd' in verifyRunToken(mint(undefined))).toBe(false);
    expect('bnd' in verifyRunToken(mint({}))).toBe(false);
  });

  it.each([
    ['a non-string value', { a: 1 }],
    ['an empty value', { a: '' }],
    ['a very long value', { a: 'x'.repeat(129) }],
    ['too many keys', { a: '1', b: '2', c: '3', d: '4', e: '5' }],
    ['an array', ['x']],
  ])('refuses to mint %s', (_name, bindings) => {
    expect(() => mint(bindings)).toThrow(RunTokenError);
  });

  it('a token whose bindings were rewritten is refused', () => {
    const [claims, sig] = mint({ candidateOrgId: 'org-C' }).split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(claims, 'base64url').toString()), bnd: { candidateOrgId: 'org-B' } })).toString('base64url');
    expect(() => verifyRunToken(`${forged}.${sig}`)).toThrow(RunTokenError);
  });
});

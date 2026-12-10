import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const env = require('../src/config/env');
const { mintRunToken, verifyRunToken, RunTokenError, PURPOSE } = require('../src/ai/agentCallback/runToken');

// Unit tests written against the surviving mutants of the first mutation run (42 survivors in runToken.js).
const NOW = 1_800_000_000_000; // ms
const now = () => NOW;
const base = { runId: 'run1', orgId: 'org1', userId: 'user1', agent: 'careerCoach', now };
env.aiService.secret = env.aiService.secret || 'unit-test-secret-0123456789abcdef';
const saved = { secret: env.aiService.secret, token: env.aiService.agentTokenSecret };
afterEach(() => Object.assign(env.aiService, { secret: saved.secret, agentTokenSecret: saved.token }));

const keyNow = () => (env.aiService.agentTokenSecret ? env.aiService.agentTokenSecret : crypto.createHmac('sha256', env.aiService.secret).update('agent-tool-token-key').digest());
const forge = (claims) => {
  const body = Buffer.from(typeof claims === 'string' ? claims : JSON.stringify(claims)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', keyNow()).update(body).digest('base64url')}`;
};
const goodClaims = (over = {}) => ({ v: 1, rid: 'r', org: 'o', usr: 'u', agent: 'a', purpose: PURPOSE, exp: Math.floor(NOW / 1000) + 100, ...over });
const decode = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
const refused = (fn, code) => {
  try { fn(); } catch (err) { expect(err).toBeInstanceOf(RunTokenError); expect(err.code).toBe(code); expect(err.message).toBe(`run token refused: ${code}`); return; }
  throw new Error(`expected a refusal with ${code}`);
};

describe('mintRunToken claims and lifetime', () => {
  it('carries exactly the claims it documents', () => {
    expect(decode(mintRunToken(base))).toEqual({ v: 1, rid: 'run1', org: 'org1', usr: 'user1', agent: 'careerCoach', purpose: 'agent-tool-read', exp: NOW / 1000 + 300 });
  });
  it('stringifies ids', () => {
    const c = decode(mintRunToken({ ...base, runId: 12, orgId: 34, userId: 56 }));
    expect([c.rid, c.org, c.usr]).toEqual(['12', '34', '56']);
  });
  it.each([[1, 30], [29.2, 30], [30, 30], [30.1, 31], [100, 100], [599.5, 600], [600, 600], [601, 600], [100000, 600]])('ttl %s seconds becomes %s', (asked, got) => {
    expect(decode(mintRunToken({ ...base, ttlSeconds: asked })).exp).toBe(NOW / 1000 + got);
  });
  it('floors the clock to whole seconds', () => {
    expect(decode(mintRunToken({ ...base, now: () => NOW + 999 })).exp).toBe(NOW / 1000 + 300);
  });
  it('bindings are optional: none, null and an empty object add no claim', () => {
    for (const bindings of [undefined, null, {}]) expect(decode(mintRunToken({ ...base, bindings }))).not.toHaveProperty('bnd');
  });
  it('carries bindings of strings', () => {
    expect(decode(mintRunToken({ ...base, bindings: { candidateOrgId: 'o9', resumeId: 'r9' } })).bnd).toEqual({ candidateOrgId: 'o9', resumeId: 'r9' });
  });
  it.each([
    ['an array', ['a']],
    ['a string', 'abc'],
    ['five entries', { a: '1', b: '2', c: '3', d: '4', e: '5' }],
    ['an empty value', { a: '' }],
    ['a number value', { a: 1 }],
    ['a null value', { a: null }],
    ['a 129-character value', { a: 'x'.repeat(129) }],
  ])('refuses bindings that are %s', (_n, bindings) => {
    refused(() => mintRunToken({ ...base, bindings }), 'malformed');
  });
  it('accepts four entries and a 128-character value', () => {
    expect(() => mintRunToken({ ...base, bindings: { a: '1', b: '2', c: '3', d: 'x'.repeat(128) } })).not.toThrow();
  });
});

describe('verifyRunToken', () => {
  it('round-trips and returns the claims', () => {
    const t = mintRunToken({ ...base, bindings: { r: 'x' } });
    expect(verifyRunToken(t, { now })).toMatchObject({ v: 1, rid: 'run1', org: 'org1', usr: 'user1', agent: 'careerCoach', bnd: { r: 'x' }, purpose: PURPOSE });
  });
  it('uses the real clock when none is given', () => {
    expect(verifyRunToken(mintRunToken({ runId: 'a', orgId: 'b', userId: 'c', agent: 'd' })).rid).toBe('a');
  });
  it.each([[undefined], [null], [42], [{}], [['a.b']]])('%j is malformed', (token) => {
    refused(() => verifyRunToken(token), 'malformed');
  });
  it('length limit: 2048 is parsed (and fails on its signature), 2049 is malformed outright', () => {
    refused(() => verifyRunToken(`${'a'.repeat(1024)}.${'b'.repeat(1023)}`), 'bad_signature'); // 2048 chars
    refused(() => verifyRunToken(`${'a'.repeat(1024)}.${'b'.repeat(1024)}`), 'malformed'); // 2049 chars
  });
  it.each([['no dot', 'abc'], ['three parts', 'a.b.c'], ['empty body', '.sig'], ['empty signature', 'body.'], ['empty string', '']])('%s is malformed', (_n, token) => {
    refused(() => verifyRunToken(token), 'malformed');
  });
  it('a wrong-length and a wrong-content signature are both bad_signature', () => {
    const [body, sig] = mintRunToken(base).split('.');
    refused(() => verifyRunToken(`${body}.${sig.slice(1)}`), 'bad_signature');
    refused(() => verifyRunToken(`${body}.${sig.replace(/^./, sig[0] === 'A' ? 'B' : 'A')}`), 'bad_signature');
    refused(() => verifyRunToken(`${body}x.${sig}`), 'bad_signature');
  });
  it('a correctly signed body that is not JSON is malformed', () => {
    refused(() => verifyRunToken(forge('not json at all')), 'malformed');
  });
  it('a correctly signed body whose JSON is null is malformed', () => {
    refused(() => verifyRunToken(forge('null')), 'malformed');
  });
  it('a good forged token passes (the forge helper matches the real key)', () => {
    expect(verifyRunToken(forge(goodClaims()), { now }).rid).toBe('r');
  });
  it.each([
    ['v is not 1', { v: 2 }],
    ['v missing', { v: undefined }],
    ['rid empty', { rid: '' }],
    ['rid not a string', { rid: 5 }],
    ['org empty', { org: '' }],
    ['org missing', { org: undefined }],
    ['usr empty', { usr: '' }],
    ['usr not a string', { usr: 7 }],
    ['agent empty', { agent: '' }],
    ['agent missing', { agent: undefined }],
    ['exp not a number', { exp: 'soon' }],
    ['exp missing', { exp: undefined }],
    ['exp infinite', { exp: Infinity }],
  ])('claims with %s are malformed', (_n, over) => {
    refused(() => verifyRunToken(forge(goodClaims(over)), { now }), 'malformed');
  });
  it('signed claims with malformed bindings are malformed; well-formed ones pass', () => {
    refused(() => verifyRunToken(forge(goodClaims({ bnd: ['x'] })), { now }), 'malformed');
    refused(() => verifyRunToken(forge(goodClaims({ bnd: { a: '' } })), { now }), 'malformed');
    expect(verifyRunToken(forge(goodClaims({ bnd: { a: 'b' } })), { now }).bnd).toEqual({ a: 'b' });
  });
  it('a wrong purpose is wrong_purpose, checked after the shape and before expiry', () => {
    refused(() => verifyRunToken(forge(goodClaims({ purpose: 'agent-tool-write' })), { now }), 'wrong_purpose');
    refused(() => verifyRunToken(forge(goodClaims({ purpose: 'x', exp: 1 })), { now }), 'wrong_purpose');
  });
  it('expiry: one second before is fine, the exact second is expired', () => {
    const exp = Math.floor(NOW / 1000) + 10;
    expect(verifyRunToken(forge(goodClaims({ exp })), { now: () => (exp - 1) * 1000 }).exp).toBe(exp);
    refused(() => verifyRunToken(forge(goodClaims({ exp })), { now: () => exp * 1000 }), 'expired');
    refused(() => verifyRunToken(forge(goodClaims({ exp })), { now: () => (exp + 5) * 1000 }), 'expired');
  });
  it('a token minted with another key is bad_signature', () => {
    const t = mintRunToken(base);
    env.aiService.agentTokenSecret = 'a-different-key';
    refused(() => verifyRunToken(t, { now }), 'bad_signature');
  });
});

describe('the signing key', () => {
  it('AGENT_TOOL_TOKEN_SECRET wins over the key derived from the service secret', () => {
    const derived = mintRunToken(base);
    env.aiService.agentTokenSecret = 'separate-agent-token-key';
    const separate = mintRunToken(base);
    expect(separate).not.toBe(derived);
    expect(verifyRunToken(separate, { now }).rid).toBe('run1');
  });
  it('with neither secret configured, minting and verifying refuse with not_configured', () => {
    env.aiService.secret = '';
    env.aiService.agentTokenSecret = '';
    refused(() => mintRunToken(base), 'not_configured');
    refused(() => verifyRunToken('a.b'), 'not_configured');
  });
});

'use strict';
// The short-lived token that lets the Python service call back into Node for an agent's READ tools (ADR 0013, checkpoint c2).
//
// Node mints it when it starts (or resumes) a run and hands it to the service, which presents it on every call-back. The service
// never builds, reads or changes one: it is an opaque string to Python. What it carries, and what the call-back endpoint trusts:
//   rid      the AgentRun this token is for (a token for run A is useless for run B)
//   org/usr  the tenant and the user the run belongs to (the service NEVER supplies either; they come from here)
//   agent    the agent definition whose read tools may be called
//   bnd      server-side bindings a tool needs (the hiring agent's candidate organisation and resume), set by Node from the application the
//            recruiter is looking at. They travel here, signed, and not in the request body, so the service can neither set nor change them.
//   exp      a few minutes at most
//   purpose  one purpose only: 'agent-tool-read'
// It is signed with a key only Node knows (AGENT_TOOL_TOKEN_SECRET, or one derived from the service secret), so the service cannot mint
// or alter one.
const crypto = require('node:crypto');
const env = require('../../config/env');

const PURPOSE = 'agent-tool-read';
const MIN_TTL_S = 30;
const MAX_TTL_S = 600;

class RunTokenError extends Error {
  // code: malformed | bad_signature | expired | wrong_purpose | not_configured
  /**
   * @param {string} code
   */
  constructor(code) {
    super(`run token refused: ${code}`);
    this.code = code;
  }
}

function key() {
  if (env.aiService.agentTokenSecret) return env.aiService.agentTokenSecret;
  if (!env.aiService.secret) throw new RunTokenError('not_configured');
  return crypto.createHmac('sha256', env.aiService.secret).update('agent-tool-token-key').digest();
}

const sign = (/** @type {string | NodeJS.ArrayBufferView<ArrayBufferLike>} */ body) => crypto.createHmac('sha256', key()).update(body).digest('base64url');

const MAX_BINDINGS = 4;
const MAX_BINDING_LENGTH = 128;

/**
 * @param {{ [s: string]: any; } | ArrayLike<any> | null | undefined} bindings
 */
function cleanBindings(bindings) {
  if (bindings === undefined || bindings === null) return undefined;
  const entries = typeof bindings === 'object' && !Array.isArray(bindings) ? Object.entries(bindings) : null;
  if (!entries || entries.length > MAX_BINDINGS || entries.some(([, v]) => typeof v !== 'string' || !v || v.length > MAX_BINDING_LENGTH)) {
    throw new RunTokenError('malformed');
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/**
 * @param {{ runId: any, orgId: any, userId: any, agent: any, bindings: any, ttlSeconds?: any, now?: any }} param0
 */
function mintRunToken({ runId, orgId, userId, agent, bindings, ttlSeconds = 300, now = Date.now }) {
  const ttl = Math.min(MAX_TTL_S, Math.max(MIN_TTL_S, Math.ceil(ttlSeconds)));
  const bnd = cleanBindings(bindings);
  const claims = { v: 1, rid: String(runId), org: String(orgId), usr: String(userId), agent, ...(bnd ? { bnd } : {}), purpose: PURPOSE, exp: Math.floor(now() / 1000) + ttl };
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${sign(body)}`;
}

/**
 * @param {string} token
 */
function verifyRunToken(token, { now = Date.now } = {}) {
  if (typeof token !== 'string' || token.length > 2048) throw new RunTokenError('malformed');
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new RunTokenError('malformed');
  const expected = Buffer.from(sign(parts[0]));
  const given = Buffer.from(parts[1]);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) throw new RunTokenError('bad_signature');
  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    throw new RunTokenError('malformed');
  }
  const text = (/** @type {string | any[]} */ v) => typeof v === 'string' && v.length > 0;
  if (!claims || claims.v !== 1 || !text(claims.rid) || !text(claims.org) || !text(claims.usr) || !text(claims.agent) || !Number.isFinite(claims.exp)) {
    throw new RunTokenError('malformed');
  }
  if (claims.bnd !== undefined) cleanBindings(claims.bnd); // present means a small object of non-empty strings
  if (claims.purpose !== PURPOSE) throw new RunTokenError('wrong_purpose');
  if (Math.floor(now() / 1000) >= claims.exp) throw new RunTokenError('expired');
  return claims;
}

module.exports = { mintRunToken, verifyRunToken, RunTokenError, PURPOSE };

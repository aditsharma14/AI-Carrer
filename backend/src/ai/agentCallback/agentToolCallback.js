'use strict';
// POST /internal/agent-tools/execute: the ONE endpoint through which the Python service reaches tenant data (ADR 0013, decision 7).
//
// It is narrow on purpose:
//   - read-only: it runs an agent's READ tools. A write tool is refused here; an approved write is executed by Node itself, under the
//     existing atomic claim, never on a call from the service. mode 'validate' checks a write tool's arguments against its input schema
//     and runs no handler.
//   - two credentials, both required: the service's HMAC (X-Service-Auth, over method, path, timestamp and body) AND the per-run token
//     Node minted (X-Agent-Run-Token). The token carries the run, the tenant and the user; the body carries only the run id, the tool, its
//     arguments and the mode. A body that names an org, a tenant or a user is refused, and arguments are stripped by the tool's own input
//     schema, so an argument called orgId never reaches a handler.
//   - the run must exist in the token's tenant, belong to the token's user, and still be running.
//   - the caller's role is looked up here, from the membership, and the tool's permission is checked against it.
// Nothing about the arguments or results is logged.
const express = require('express');
const { z } = require('zod');
const env = require('../../config/env');
const ApiError = require('../../lib/ApiError');
const logger = require('../../config/logger');
const { verifyServiceAuth } = require('./serviceAuth');
const { verifyRunToken, RunTokenError } = require('./runToken');
const { getAgent } = require('../agents');
const { executeTool, permitted } = require('../runtime/tool');

const PATH = '/internal/agent-tools/execute';
const EPHEMERAL = 'ephemeral-'; // a run whose record could not be written (the store was down) has no stored run to check

const body = z.object({ runId: z.string().min(1).max(128), tool: z.string().min(1).max(128), args: z.record(z.string(), z.unknown()).optional(), mode: z.enum(['execute', 'validate']) }).strict();

const deps = {
  membershipRepository: () => require('../../modules/identity/membership.repository'),
  agentRunRepository: () => require('../../modules/agentRuns/agentRun.repository'),
};

function enabled() {
  return Boolean(env.aiService.flags.agent && env.aiService.secret);
}

/**
 * @param {import("express-serve-static-core").Request<{}, any, any, import("qs").ParsedQs, Record<string, any>>} req
 * @param {import("express-serve-static-core").Response<any, Record<string, any>, number>} res
 */
async function handle(req, res) {
  if (!verifyServiceAuth({ secret: env.aiService.secret, method: req.method, path: `${req.baseUrl}${req.path}`, rawBody: /** @type {any} */ (req).rawBody, header: req.get('X-Service-Auth') })) {
    throw ApiError.unauthorized('Invalid service credentials');
  }
  let claims;
  try {
    claims = verifyRunToken(/** @type {any} */ (req.get('X-Agent-Run-Token')));
  } catch (err) {
    if (err instanceof RunTokenError) throw ApiError.unauthorized('Invalid run token');
    throw err;
  }
  const parsed = body.safeParse(req.body);
  if (!parsed.success) throw ApiError.badRequest('The request does not match the contract');
  const { runId, tool: toolName, args, mode } = parsed.data;
  if (runId !== claims.rid) throw ApiError.forbidden('This token is not for this run'); // a token for run A is refused for run B

  const agent = getAgent(claims.agent);
  const tool = agent && agent.tools.find((t) => t.name === toolName);
  if (!tool) throw ApiError.notFound('Tool');
  if (tool.write && mode === 'execute') throw ApiError.forbidden('Write tools are never executed on this endpoint');

  if (!claims.rid.startsWith(EPHEMERAL)) {
    const run = await deps.agentRunRepository().findByIdScoped(claims.org, claims.rid);
    if (!run || String(run.userId) !== claims.usr || run.agent !== claims.agent) throw ApiError.forbidden('This run is not available');
    if (run.status !== 'running') throw ApiError.conflict('This run is not running');
  }
  const membership = await deps.membershipRepository().findByOrgAndUser(claims.org, claims.usr);
  const role = membership && membership.status === 'active' ? membership.role : null;
  if (!permitted(role, tool)) throw ApiError.forbidden('This tool is not permitted for this user');

  if (mode === 'validate') {
    const checked = tool.input.safeParse(args ?? {});
    res.json(checked.success ? { ok: true, args: checked.data } : { ok: false, issues: checked.error.issues.map((/** @type {{ path: any; message: any; }} */ i) => ({ path: i.path, message: i.message })) });
    return;
  }
  // The context (including any bindings) comes from the token and the membership, never from the request.
  const ctx = { orgId: claims.org, userId: claims.usr, role, ...(claims.bnd ? { bindings: claims.bnd } : {}) };
  const outcome = await executeTool(/** @type {any} */ (tool), /** @type {any} */ (args), ctx, { timeoutMs: env.agents.toolTimeoutMs, retries: env.agents.toolRetries });
  const { validatedArgs: _omit, ...trace } = outcome.trace;
  logger.info('agent tool call', { runId: claims.rid, agent: claims.agent, tool: toolName, ok: outcome.ok });
  res.json(outcome.ok ? { ok: true, data: outcome.data, trace } : { ok: false, error: outcome.error, trace });
}

const router = express.Router();
router.use((req, res, next) => (enabled() ? next() : next(ApiError.notFound('Route'))));
router.post(
  '/execute',
  express.json({ limit: '64kb', verify: (req, res, buf) => (/** @type {any} */ (req).rawBody = buf) }),
  (req, res, next) => handle(req, res).catch(next)
);

module.exports = { router, PATH, deps };

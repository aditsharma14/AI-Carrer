const demoService = require('./demo.service');
const ApiError = require('../../lib/ApiError');
const { setRefreshCookie, contextOf } = require('../identity/identity.controller');

/**
 * @param {any} req
 * @param {{ json: (body: any) => void }} res
 */
async function accounts(req, res) {
  if (!demoService.isEnabled()) throw ApiError.notFound('Route');
  return res.json({ accounts: demoService.listAccounts() });
}

/**
 * @param {any} req
 * @param {any} res
 */
async function login(req, res) {
  const { refreshToken, ...result } = await demoService.loginAs(req.body.account, contextOf(req));
  setRefreshCookie(res, refreshToken);
  res.status(200).json(result);
}

module.exports = { accounts, login };

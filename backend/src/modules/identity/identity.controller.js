const ms = require('ms');
const { isGone } = require('../../lib/atAnswer');
const env = require('../../config/env');
const identityService = require('./identity.service');
const orgInviteService = require('./orgInvite.service');

// Controllers only do three things: pull data out of the request, call
// exactly one service function, shape the response. No branching on
// business rules — that's what makes them safe to skim in five seconds.

const REFRESH_COOKIE = 'refreshToken';
const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true, // never readable by frontend JS — the #1 XSS mitigation for this token
  secure: env.nodeEnv === 'production',
  sameSite: env.cookie.sameSite, // COOKIE_SAMESITE: lax by default, none for a cross-site web app
  maxAge: ms(/** @type {any} */ (env.jwt.refreshTtl)),
  path: env.cookie.path, // only the auth routes ever see it
};

// clearCookie must name the same path and flags the cookie was set with, or the browser keeps it.
const { maxAge: _maxAge, ...CLEAR_COOKIE_OPTIONS } = REFRESH_COOKIE_OPTIONS;

/**
 * @param {{ cookie: (arg0: string, arg1: any, arg2: { httpOnly: boolean; // never readable by frontend JS — the #1 XSS mitigation for this token
secure: boolean; sameSite: string; // COOKIE_SAMESITE: lax by default, none for a cross-site web app
maxAge: any; path: string; }) => void; }} res
* @param {any} refreshToken
*/
function setRefreshCookie(res, refreshToken) {
  res.cookie(REFRESH_COOKIE, refreshToken, REFRESH_COOKIE_OPTIONS);
}

// What the service records about the device a session is on.
const contextOf = (/** @type {any} */ req) => ({ deviceLabel: req.get('user-agent'), returningDevice: Boolean(req.signIn?.known), gone: () => isGone(req.res) });

/**
 * @param {any} req
 * @param {any} res
 */
async function signup(req, res) {
  const { refreshToken, ...result } = await identityService.signup(req.body, contextOf(req));
  if (result.pending) return res.status(202).json({ status: 'check_your_email', message: 'Check your email to finish. If this address can be used, we sent you a message.' });
  setRefreshCookie(res, refreshToken);
  return res.status(201).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function invitationPreview(req, res) {
  res.status(200).json(await orgInviteService.previewForSignup(req.body.inviteToken));
}

/**
 * @param {any} req
 * @param {any} res
 */
async function login(req, res) {
  const { refreshToken, ...result } = await identityService.login(req.body, contextOf(req));
  setRefreshCookie(res, refreshToken);
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function refresh(req, res) {
  const { refreshToken, ...result } = await identityService.refreshTokens(req.cookies[REFRESH_COOKIE]);
  setRefreshCookie(res, refreshToken);
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {{ clearCookie: (arg0: string, arg1: { httpOnly: boolean; // never readable by frontend JS — the #1 XSS mitigation for this token
secure: boolean; sameSite: string; path: string; }) => void; status: (arg0: number) => { (): any; new (): any; send: { (): void; new (): any; }; }; }} res
*/
async function logout(req, res) {
  await identityService.logout(req.user.id, req.user.sessionId);
  res.clearCookie(REFRESH_COOKIE, CLEAR_COOKIE_OPTIONS);
  res.status(204).send();
}

/**
 * @param {any} req
 * @param {{ clearCookie: (arg0: string, arg1: { httpOnly: boolean; // never readable by frontend JS — the #1 XSS mitigation for this token
secure: boolean; sameSite: string; path: string; }) => void; status: (arg0: number) => { (): any; new (): any; send: { (): void; new (): any; }; }; }} res
*/
async function logoutEverywhere(req, res) {
  await identityService.logoutEverywhere(req.user.id);
  res.clearCookie(REFRESH_COOKIE, CLEAR_COOKIE_OPTIONS);
  res.status(204).send();
}

/**
 * @param {any} req
 * @param {any} res
 */
async function me(req, res) {
  const user = await identityService.getMe(req.user.id);
  res.status(200).json(user);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function updateProfile(req, res) {
  const user = await identityService.updateProfile(req.user.id, req.body);
  res.status(200).json(user);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function changePassword(req, res) {
  await identityService.changePassword(req.user.id, req.body);
  res.status(204).send();
}

/**
 * @param {any} req
 * @param {any} res
 */
async function listMyMemberships(req, res) {
  const memberships = await identityService.listMyMemberships(req.user.id);
  res.status(200).json(memberships);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function getOrgSettings(req, res) {
  const settings = await identityService.getOrgSettings(req.tenant.id);
  res.status(200).json(settings);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function updateOrgSettings(req, res) {
  const settings = await identityService.updateOrgSettings(req.tenant.id, req.user.id, req.body);
  res.status(200).json(settings);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function listMembers(req, res) {
  const members = await identityService.listMembers(req.tenant.id);
  res.status(200).json(members);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function removeMember(req, res) {
  await identityService.removeMember(req.tenant.id, req.user.id, req.params.membershipId);
  res.status(204).send();
}

/**
 * @param {any} req
 * @param {any} res
 */
async function changeMemberRole(req, res) {
  const member = await identityService.changeMemberRole(req.tenant.id, req.user.id, req.params.membershipId, req.body.role, req.body.expectedRole);
  res.status(200).json(member);
}

module.exports = {
  changeMemberRole,
  setRefreshCookie, // the demo sign-in (modules/demo) sets the same cookie
  contextOf,
  signup,
  invitationPreview,
  login,
  refresh,
  logout,
  logoutEverywhere,
  me,
  updateProfile,
  changePassword,
  listMyMemberships,
  getOrgSettings,
  updateOrgSettings,
  listMembers,
  removeMember,
};

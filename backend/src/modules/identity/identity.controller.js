const ms = require('ms');
const env = require('../../config/env');
const identityService = require('./identity.service');

// Controllers only do three things: pull data out of the request, call
// exactly one service function, shape the response. No branching on
// business rules — that's what makes them safe to skim in five seconds.

const REFRESH_COOKIE = 'refreshToken';
const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true, // never readable by frontend JS — the #1 XSS mitigation for this token
  secure: env.nodeEnv === 'production',
  sameSite: env.cookie.sameSite, // COOKIE_SAMESITE: lax by default, none for a cross-site web app
  maxAge: ms(env.jwt.refreshTtl),
  path: env.cookie.path, // only the auth routes ever see it (AUTH-03)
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
const contextOf = (/** @type {{ get: (arg0: string) => any; }} */ req) => ({ deviceLabel: req.get('user-agent') });

/**
 * @param {{ body: { name: any; email: any; password: any; organizationName: any; role: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: any): void; new (): any; }; }; }} res
 */
async function signup(req, res) {
  const { refreshToken, ...result } = await identityService.signup(req.body, contextOf(req));
  setRefreshCookie(res, refreshToken);
  res.status(201).json(result);
}

/**
 * @param {{ body: { email: any; password: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { accessToken: any; user: { id: string; name: any; email: any; emailVerified: boolean; }; }): void; new (): any; }; }; }} res
 */
async function login(req, res) {
  const { refreshToken, ...result } = await identityService.login(req.body, contextOf(req));
  setRefreshCookie(res, refreshToken);
  res.status(200).json(result);
}

/**
 * @param {{ cookies: { [x: string]: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { accessToken: any; }): void; new (): any; }; }; }} res
 */
async function refresh(req, res) {
  const { refreshToken, ...result } = await identityService.refreshTokens(req.cookies[REFRESH_COOKIE]);
  setRefreshCookie(res, refreshToken);
  res.status(200).json(result);
}

/**
 * @param {{ user: { id: any; sessionId: any; }; }} req
 * @param {{ clearCookie: (arg0: string, arg1: { httpOnly: boolean; // never readable by frontend JS — the #1 XSS mitigation for this token
secure: boolean; sameSite: string; path: string; }) => void; status: (arg0: number) => { (): any; new (): any; send: { (): void; new (): any; }; }; }} res
*/
async function logout(req, res) {
  await identityService.logout(req.user.id, req.user.sessionId);
  res.clearCookie(REFRESH_COOKIE, CLEAR_COOKIE_OPTIONS);
  res.status(204).send();
}

/**
 * @param {{ user: { id: any; }; }} req
 * @param {{ clearCookie: (arg0: string, arg1: { httpOnly: boolean; // never readable by frontend JS — the #1 XSS mitigation for this token
secure: boolean; sameSite: string; path: string; }) => void; status: (arg0: number) => { (): any; new (): any; send: { (): void; new (): any; }; }; }} res
*/
async function logoutEverywhere(req, res) {
  await identityService.logoutEverywhere(req.user.id);
  res.clearCookie(REFRESH_COOKIE, CLEAR_COOKIE_OPTIONS);
  res.status(204).send();
}

/**
 * @param {{ user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; name: any; email: any; emailVerified: boolean; }): void; new (): any; }; }; }} res
 */
async function me(req, res) {
  const user = await identityService.getMe(req.user.id);
  res.status(200).json(user);
}

/**
 * @param {{ user: { id: any; }; body: { name: any; email: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; name: any; email: any; emailVerified: boolean; }): void; new (): any; }; }; }} res
 */
async function updateProfile(req, res) {
  const user = await identityService.updateProfile(req.user.id, req.body);
  res.status(200).json(user);
}

/**
 * @param {{ user: { id: any; }; body: { currentPassword: any; newPassword: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; send: { (): void; new (): any; }; }; }} res
 */
async function changePassword(req, res) {
  await identityService.changePassword(req.user.id, req.body);
  res.status(204).send();
}

/**
 * @param {{ user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { orgId: string; orgName: any; role: "org_admin" | "recruiter" | "hiring_manager" | "interviewer" | "seeker"; }[]): void; new (): any; }; }; }} res
 */
async function listMyMemberships(req, res) {
  const memberships = await identityService.listMyMemberships(req.user.id);
  res.status(200).json(memberships);
}

/**
 * @param {{ tenant: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: import("mongoose").Document<unknown, {}, { name: string; plan: "free" | "starter" | "growth" | "enterprise"; settings?: { allowSeekerSelfSignup: boolean; } | null | undefined; } & import("mongoose").DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ name: string; plan: "free" | "starter" | "growth" | "enterprise"; settings?: { allowSeekerSelfSignup: boolean; } | null | undefined; } & import("mongoose").DefaultTimestampProps & { _id: import("mongoose").Types.ObjectId; } & { __v: number; }, "id"> & import("mongoose").HydratedDocumentOverrides<{ id: string; }>): void; new (): any; }; }; }} res
 */
async function getOrgSettings(req, res) {
  const settings = await identityService.getOrgSettings(req.tenant.id);
  res.status(200).json(settings);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; body: any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: (import("mongoose").Document<unknown, {}, { name: string; plan: "free" | "starter" | "growth" | "enterprise"; settings?: { allowSeekerSelfSignup: boolean; } | null | undefined; } & import("mongoose").DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ name: string; plan: "free" | "starter" | "growth" | "enterprise"; settings?: { allowSeekerSelfSignup: boolean; } | null | undefined; } & import("mongoose").DefaultTimestampProps & { _id: import("mongoose").Types.ObjectId; } & { __v: number; }, "id"> & import("mongoose").HydratedDocumentOverrides<{ id: string; }>) | null): void; new (): any; }; }; }} res
 */
async function updateOrgSettings(req, res) {
  const settings = await identityService.updateOrgSettings(req.tenant.id, req.user.id, req.body);
  res.status(200).json(settings);
}

/**
 * @param {{ tenant: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { membershipId: string; id: string; name: any; email: any; role: "org_admin" | "recruiter" | "hiring_manager" | "interviewer" | "seeker"; status: "active" | "invited" | "suspended"; }[]): void; new (): any; }; }; }} res
 */
async function listMembers(req, res) {
  const members = await identityService.listMembers(req.tenant.id);
  res.status(200).json(members);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; body: { email: any; role: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { message: string; }): void; new (): any; }; }; }} res
 */
async function inviteMember(req, res) {
  await identityService.inviteMember(req.tenant.id, req.user.id, req.body);
  res.status(201).json({ message: 'Invite processed. If an account exists for that email, the person has been invited.' });
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { membershipId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; send: { (): void; new (): any; }; }; }} res
 */
async function removeMember(req, res) {
  await identityService.removeMember(req.tenant.id, req.user.id, req.params.membershipId);
  res.status(204).send();
}

module.exports = {
  setRefreshCookie, // the demo sign-in (modules/demo) sets the same cookie
  contextOf,
  signup,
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
  inviteMember,
  removeMember,
};

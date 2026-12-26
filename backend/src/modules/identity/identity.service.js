// ---- auth -------------------------------------------------------------------
const bcrypt = require('./passwordHash');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const logger = require('../../config/logger');
const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const userRepository = require('./user.repository');
const sessionRepository = require('./session.repository');
const organizationRepository = require('./organization.repository');
const membershipRepository = require('./membership.repository');
const membershipCache = require('./membershipCache');
const auditService = require('../audit/audit.service');
const credentials = require('./credentials');
const accountRecoveryService = require('./accountRecovery.service');

const { BCRYPT_COST, DUMMY_PASSWORD_HASH, hashToken, labelOf, refreshExpiry, signAccessToken, signRefreshToken, startSession, toPublicUser } = require('./identityTokens');
const { changeMemberRole, getOrgSettings, listMembers, listMyMemberships, removeMember, updateOrgSettings } = require('./identityTeam');
const orgInviteService = require('./orgInvite.service');

// Real email connected: nobody gets a session before the mailbox is proven.
const confirmationRequired = () => env.email.provider === 'smtp';
const loginRefusal = () =>
  ApiError.unauthorized(
    confirmationRequired()
      ? 'Wrong details, or the address is not confirmed yet. If you have not confirmed it, choose "Forgot your password?" for a link that confirms it.'
      : 'Invalid email or password'
  );

/**
 * @param {{ name: any, email: any, password: any, organizationName: any, role: any, inviteToken?: string }} param0
 * @param {{ deviceLabel?: string | undefined, returningDevice?: boolean, gone?: () => boolean }} [context]
 */
async function signup({ name, email, password, organizationName, role, inviteToken }, context = {}) {
  // Hash first, whether or not the email is taken, so a taken email costs the same time
  // as a new one. The refusal below is as generic as it can be, but a 409 versus a 201
  // still tells a caller the address is taken: closing that fully needs an email
  // verification step, which does not exist yet.
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST, { gone: context.gone });
  // A signup link (ADR 0037) is checked before anything is written; a link that is not usable for this address is refused as one
  // error whatever is wrong with it. It is spent inside the transaction below.
  const invitation = inviteToken ? await orgInviteService.resolveForSignup(inviteToken, email) : null;
  const existing = await userRepository.existsByEmail(email);
  // With real email connected nobody is told by the form whether an address has an account: both answers are "check your email", and the
  // owner of a known address is mailed (ADR 0047). With email off there is nobody to tell, so the answer stays 409.
  const hideKnown = env.email.provider === 'smtp' && !invitation;
  if (existing && hideKnown) {
    await accountRecoveryService.noticeKnownAddress(email);
    return { pending: true };
  }
  if (existing) throw ApiError.conflict('We could not create an account with these details. If you already have an account, sign in instead.');

  // Signing up always creates the user's own organization — for an
  // org_admin that's their company's hiring workspace; for a seeker it's a
  // personal tenant that scopes their resumes/coaching data. This keeps
  // every document in the system tenant-scoped with no "users without an
  // org" special case threaded through the rest of the app.
  //
  // All the writes (user, organization, membership, session) commit together or not at
  // all: before this, a failure after the user was saved left an account with
  // no organization, which could never sign in to anything and could not sign up again.
  let result;
  try {
  result = await membershipCache.clearAfter(() => transaction.run(async (session) => {
    // Opening the invitation's link proves the mailbox, so that address counts as verified.
    const user = await userRepository.create({ name, email, passwordHash, ...(invitation ? { emailVerifiedAt: new Date() } : {}), ...(invitation ? { lastOrgId: invitation.orgId } : {}) }, { session });
    const organization = await organizationRepository.create({ name: organizationName }, { session });
    await membershipRepository.create({ orgId: organization._id, userId: user._id, role }, { session });
    if (invitation) await orgInviteService.joinInTransaction(invitation, user._id, { session });

    // Nobody is signed in by typing an address when the form hides which ones are known: the session starts when they sign in.
    if (hideKnown) return { created: user, response: { pending: true } };
    const tokens = await startSession(user, context, { session });
    return { created: user, response: { user: toPublicUser(user), ...tokens, ...(invitation ? { joinedOrgId: String(invitation.orgId) } : {}) } };
  }));
  } catch (error) {
    // Two sign-ups for one new address at once: the second finds the first one's account only when it writes. With real email that is a known
    // address like any other, so it gets the same answer (not a 409, which would show that the address has an account).
    if (hideKnown && error instanceof Error && 'code' in error && error.code === 11000) {
      await accountRecoveryService.noticeKnownAddress(email);
      return { pending: true };
    }
    throw error;
  }
  // After the commit, and never an error: the account exists whether or not the email could be queued.
  await auditService.record(null, result.created._id, 'auth.signup', { targetType: 'User', targetId: result.created._id }); // R7: the one sign-up route had no event
  if (!invitation) await (hideKnown ? accountRecoveryService.sendConfirmAddressFor(result.created) : accountRecoveryService.sendVerificationFor(result.created));
  return result.response;
}

/**
 * @param {{ email: any, password: any }} param0
 * @param {{ deviceLabel?: any, returningDevice?: boolean, gone?: () => boolean }} [context]
 */
async function login({ email, password }, context = {}) {
  const user = await userRepository.findByEmail(email);
  // One bcrypt comparison either way, and one message either way.
  const passwordMatches = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_PASSWORD_HASH, { returning: Boolean(context.returningDevice), gone: context.gone });
  // With real email connected an address that was never confirmed is refused as a wrong password is: the password is compared first (the same
  // work), and the answer, the counting and the words are the same, so the sign-in form says nothing about which addresses exist (ADR 0047).
  if (!user || !passwordMatches || (confirmationRequired() && !user.emailVerifiedAt)) throw loginRefusal();

  // The session is written in a transaction that requires the credentials to still be the ones just checked.
  const tokens = await transaction.run(async (session) => {
    if (!(await credentials.stillAsChecked(user, { session }))) return null;
    return startSession(user, context, { session });
  });
  if (!tokens) throw loginRefusal();
  await auditService.record(null, user._id, 'auth.login', { targetType: 'User', targetId: user._id, metadata: { deviceLabel: labelOf(context.deviceLabel) } });
  return { user: toPublicUser(user), ...tokens };
}

// Refresh rotates the token inside its session's family. A token that verifies but no
// longer matches the session's current hash was already rotated away: it is being replayed,
// by a thief or by a stale copy, so the WHOLE family is revoked and whoever holds any of its
// tokens, the real owner included, must sign in again. Reuse is rare and the cost is one
// sign-in; the alternative is letting a stolen token keep working.
/**
 * @param {any} refreshToken
 */
async function refreshTokens(refreshToken) {
  if (!refreshToken) throw ApiError.unauthorized('Missing refresh token');

  let payload;
  try {
    payload = /** @type {any} */ (jwt.verify(refreshToken, /** @type {any} */ (env.jwt.refreshSecret), { algorithms: ['HS256'] }));
  } catch {
    throw ApiError.unauthorized('Invalid or expired refresh token');
  }
  // A token from before sessions existed names no session: its owner signs in once more.
  if (!payload.sid) throw ApiError.unauthorized('Please sign in again');

  const stored = await sessionRepository.findById(payload.sid);
  if (!stored || stored.revokedAt || String(stored.userId) !== String(payload.sub)) {
    throw ApiError.unauthorized('Refresh token has been revoked');
  }

  const presented = hashToken(refreshToken);
  const revokeFamily = async (/** @type {string} */ reason) => {
    await sessionRepository.revokeFamily(stored.familyId);
    logger.warn(`refresh token ${reason}; the whole session family was revoked`, { userId: String(stored.userId), familyId: stored.familyId });
    throw ApiError.unauthorized('Refresh token has been revoked');
  };

  if (stored.tokenHash !== presented) return revokeFamily('was reused after rotation');

  const user = await userRepository.findById(/** @type {any} */ (payload.sub));
  if (!user) throw ApiError.unauthorized('Refresh token has been revoked');

  const next = signRefreshToken(user, stored._id);
  const rotated = await sessionRepository.rotate(stored._id, presented, hashToken(next), refreshExpiry());
  // Lost a race with another use of the same token: that is reuse too.
  if (!rotated) return revokeFamily('was presented twice at once');

  return { accessToken: signAccessToken(user, stored._id), refreshToken: next };
}

// Signs out the device this access token belongs to, and only that one.
/**
 * @param {any} userId
 * @param {any} sessionId
 */
async function logout(userId, sessionId) {
  if (sessionId) await sessionRepository.revokeOne(sessionId, userId);
}

// "Log out everywhere": every device of this user.
/**
 * @param {any} userId
 */
async function logoutEverywhere(userId) {
  await sessionRepository.revokeAllForUser(userId);
  await auditService.record(null, userId, 'auth.logout_everywhere', { targetType: 'User', targetId: userId });
}

/**
 * @param {any} userId
 */
async function getMe(userId) {
  const user = await userRepository.findById(userId);
  if (!user) throw ApiError.notFound('User');
  return toPublicUser(user);
}

// ---- profile ----------------------------------------------------------------

/**
 * @param {any} userId
 * @param {{ name?: string, lastOrgId?: string }} param1
 */
async function updateProfile(userId, { name, lastOrgId }) {
  // The email address is not changed here: see emailChange.service.js.
  if (lastOrgId && !(await membershipRepository.findActiveByOrgAndUser(lastOrgId, userId))) {
    throw ApiError.badRequest('You are not a member of that organization');
  }
  const user = await userRepository.updateById(userId, { ...(name !== undefined ? { name } : {}), ...(lastOrgId ? { lastOrgId } : {}) });
  return toPublicUser(user);
}

/**
 * @param {any} userId
 * @param {{ currentPassword: any, newPassword: any }} param1
 */
async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await userRepository.findById(userId);
  const matches = await bcrypt.compare(currentPassword, /** @type {any} */ (user).passwordHash);
  if (!matches) throw ApiError.badRequest('Current password is incorrect');

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  // The new password and the end of every session and every unused link commit together; whoever held a credential before may not be the
  // person who just changed the password, so this device signs in again too.
  const changed = await transaction.run(async (session) => {
    const updated = await userRepository.setPasswordAtVersion(userId, credentials.versionOf(user), passwordHash, { session });
    if (!updated) return false;
    await credentials.endSessionsAndLinks(userId, { session });
    return true;
  });
  if (!changed) throw ApiError.badRequest('Current password is incorrect');
  await auditService.record(null, userId, 'auth.password_changed', { targetType: 'User', targetId: userId });
}

module.exports = {
  signup,
  login,
  refreshTokens,
  logout,
  logoutEverywhere,
  getMe,
  updateProfile,
  changePassword,
  listMyMemberships,
  getOrgSettings,
  updateOrgSettings,
  listMembers,
  removeMember,
  changeMemberRole,
};

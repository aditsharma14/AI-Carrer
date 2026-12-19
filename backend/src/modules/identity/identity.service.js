const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const ms = require('ms');
const mongoose = require('mongoose');
const env = require('../../config/env');
const logger = require('../../config/logger');
const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const userRepository = require('./user.repository');
const sessionRepository = require('./session.repository');
const organizationRepository = require('./organization.repository');
const membershipRepository = require('./membership.repository');
const auditService = require('../audit/audit.service');
const { sendInviteEmail } = require('./inviteEmail');
const accountRecoveryService = require('./accountRecovery.service');

const BCRYPT_COST = 12;

// ---- token helpers --------------------------------------------------------
// Passwords are low-entropy (humans pick them) -> bcrypt, which is
// deliberately slow to resist brute force. Refresh tokens are already
// high-entropy signed JWTs -> sha256 is the right tool there; running bcrypt
// on something that's already unguessable just burns CPU for no benefit.
/**
 * @param {string | NodeJS.ArrayBufferView<ArrayBufferLike>} token
 */
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Both tokens name the session (`sid`) they belong to. The access token carries no email
// (SEC-06): it needs only who and which session. Every token is signed and, on the way
// back in, verified with HS256 only (see auth.middleware.js and refreshTokens below).
const SIGN_OPTIONS = { algorithm: 'HS256' };

/**
 * @param {mongoose.Document<unknown, {}, { name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps & { _id: mongoose.Types.ObjectId; } & { __v: number; }, "id"> & mongoose.HydratedDocumentOverrides<{ id: string; }>} user
 * @param {mongoose.Types.ObjectId} sessionId
 */
function signAccessToken(user, sessionId) {
  return jwt.sign({ sub: String(user._id), sid: String(sessionId) }, env.jwt.accessSecret, { ...SIGN_OPTIONS, expiresIn: env.jwt.accessTtl });
}

// jti makes every refresh token unique even when two are signed in the same second;
// without it a rotation could produce a token identical to the one it replaces.
/**
 * @param {mongoose.Document<unknown, {}, { name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps & { _id: mongoose.Types.ObjectId; } & { __v: number; }, "id"> & mongoose.HydratedDocumentOverrides<{ id: string; }>} user
 * @param {mongoose.Types.ObjectId} sessionId
 */
function signRefreshToken(user, sessionId) {
  return jwt.sign({ sub: String(user._id), sid: String(sessionId), jti: crypto.randomUUID() }, env.jwt.refreshSecret, { ...SIGN_OPTIONS, expiresIn: env.jwt.refreshTtl });
}

const refreshExpiry = () => new Date(Date.now() + ms(env.jwt.refreshTtl));
const labelOf = (/** @type {any} */ deviceLabel) => String(deviceLabel || '').slice(0, 120);

// Signs a person in on one device: a new Session (its own family) plus the first token pair.
// Several devices can be signed in at once, each with its own session.
/**
 * @param {mongoose.Document<unknown, {}, { name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps & { _id: mongoose.Types.ObjectId; } & { __v: number; }, "id"> & mongoose.HydratedDocumentOverrides<{ id: string; }>} user
 * @param {{ deviceLabel: any }} param1
 * @param {{ session: ClientSession }} param2
 */
async function startSession(user, { deviceLabel } = {}, { session } = {}) {
  const sessionId = new mongoose.Types.ObjectId();
  const refreshToken = signRefreshToken(user, sessionId);
  await sessionRepository.create(
    { _id: sessionId, userId: user._id, familyId: crypto.randomUUID(), tokenHash: hashToken(refreshToken), deviceLabel: labelOf(deviceLabel), expiresAt: refreshExpiry() },
    { session }
  );
  return { accessToken: signAccessToken(user, sessionId), refreshToken };
}

/**
 * @param {(mongoose.Document<unknown, {}, { name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps & { _id: mongoose.Types.ObjectId; } & { __v: number; }, "id"> & mongoose.HydratedDocumentOverrides<{ id: string; }>) | null} user
 */
function toPublicUser(user) {
  return { id: String(user._id), name: user.name, email: user.email, emailVerified: Boolean(user.emailVerifiedAt) };
}

// A real bcrypt hash (cost 12, of a throwaway string) to compare against when the email is
// unknown, so a login attempt costs the same whether or not the account exists (AUTH-02).
// Without it an unknown email returns in microseconds and a known one in about 400 ms.
const DUMMY_PASSWORD_HASH = '$2b$12$QZ.7TBHuUURMULTGtVuCD.FVYPqbHhOFvsbbQMrBaUVVlkvmCQqs2';

// ---- auth -------------------------------------------------------------------

/**
 * @param {{ name: any, email: any, password: any, organizationName: any, role: any }} param0
 */
async function signup({ name, email, password, organizationName, role }, context = {}) {
  // Hash first, whether or not the email is taken, so a taken email costs the same time
  // as a new one. The refusal below is as generic as it can be, but a 409 versus a 201
  // still tells a caller the address is taken: closing that fully needs an email
  // verification step (finding AUTH-01), which does not exist yet.
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const existing = await userRepository.existsByEmail(email);
  if (existing) throw ApiError.conflict('We could not create an account with these details. If you already have an account, sign in instead.');

  // Signing up always creates the user's own organization — for an
  // org_admin that's their company's hiring workspace; for a seeker it's a
  // personal tenant that scopes their resumes/coaching data. This keeps
  // every document in the system tenant-scoped with no "users without an
  // org" special case threaded through the rest of the app.
  //
  // All the writes (user, organization, membership, session) commit together or not at
  // all (DATA-03): before this, a failure after the user was saved left an account with
  // no organization, which could never sign in to anything and could not sign up again.
  const result = await transaction.run(async (session) => {
    const user = await userRepository.create({ name, email, passwordHash }, { session });
    const organization = await organizationRepository.create({ name: organizationName }, { session });
    await membershipRepository.create({ orgId: organization._id, userId: user._id, role }, { session });

    const tokens = await startSession(user, context, { session });
    return { created: user, response: { user: toPublicUser(user), ...tokens } };
  });
  // After the commit, and never an error: the account exists whether or not the email could be queued.
  await auditService.record(null, result.created._id, 'auth.signup', { targetType: 'User', targetId: result.created._id }); // R7: the one sign-up route had no event
  await accountRecoveryService.sendVerificationFor(result.created);
  return result.response;
}

/**
 * @param {{ email: any, password: any }} param0
 */
async function login({ email, password }, context = {}) {
  const user = await userRepository.findByEmail(email);
  // One bcrypt comparison either way, and one message either way.
  const passwordMatches = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_PASSWORD_HASH);
  if (!user || !passwordMatches) throw ApiError.unauthorized('Invalid email or password');

  const tokens = await startSession(user, context);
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
    payload = jwt.verify(refreshToken, env.jwt.refreshSecret, { algorithms: ['HS256'] });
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

  const user = await userRepository.findById(payload.sub);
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
 * @param {{ name: any, email: any }} param1
 */
async function updateProfile(userId, { name, email }) {
  const conflictingUser = await userRepository.findByEmail(email);
  if (conflictingUser && String(conflictingUser._id) !== String(userId)) {
    throw ApiError.conflict('Email already in use');
  }
  const before = await userRepository.findById(userId);
  const emailChanged = Boolean(before) && before.email !== email.toLowerCase();
  // A new address is unverified until its owner opens the link sent to it.
  const user = await userRepository.updateById(userId, emailChanged ? { name, email, emailVerifiedAt: null } : { name, email });
  if (emailChanged) await accountRecoveryService.sendVerificationFor(user);
  return toPublicUser(user);
}

/**
 * @param {any} userId
 * @param {{ currentPassword: any, newPassword: any }} param1
 */
async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await userRepository.findById(userId);
  const matches = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!matches) throw ApiError.badRequest('Current password is incorrect');

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await userRepository.updateById(userId, { passwordHash });
  // Whoever held a session before may not be the person who just changed the password,
  // so every session ends, this device's included: all of them sign in again (SEC-02).
  await sessionRepository.revokeAllForUser(userId);
  await auditService.record(null, userId, 'auth.password_changed', { targetType: 'User', targetId: userId });
}

// ---- organization -----------------------------------------------------------

/**
 * @param {any} userId
 */
async function listMyMemberships(userId) {
  const memberships = await membershipRepository.findActiveByUserId(userId);
  return memberships.map((m) => ({
    orgId: String(m.orgId._id),
    orgName: m.orgId.name,
    role: m.role,
  }));
}

/**
 * @param {any} orgId
 */
async function getOrgSettings(orgId) {
  const organization = await organizationRepository.findById(orgId);
  if (!organization) throw ApiError.notFound('Organization');
  return organization;
}

/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} updates
 */
async function updateOrgSettings(orgId, actorUserId, updates) {
  const organization = await organizationRepository.updateById(orgId, updates);
  await auditService.record(orgId, actorUserId, 'org.settings_updated', { targetType: 'Organization', targetId: orgId, metadata: updates });
  return organization;
}

// ---- team -------------------------------------------------------------------

/**
 * @param {any} orgId
 */
async function listMembers(orgId) {
  const memberships = await membershipRepository.listByOrg(orgId);
  return memberships.map((m) => ({
    membershipId: String(m._id),
    id: String(m.userId._id),
    name: m.userId.name,
    email: m.userId.email,
    role: m.role,
    status: m.status,
  }));
}

/**
 * @param {any} orgId
 * @param {any} invitedByUserId
 * @param {{ email: any, role: any }} param2
 */
async function inviteMember(orgId, invitedByUserId, { email, role }) {
  const invitee = await userRepository.findByEmail(email);
  // Scope limit, called out deliberately: an invite only takes effect for someone who
  // already has an account. For an address with no account the answer is the SAME as for one
  // that has (AUTH-02), so the invite form cannot be used to find out who is registered;
  // nothing is created and nothing is sent. Inviting someone with NO account (a signup link
  // carrying a single-use token) is still to do.
  if (!invitee) return;

  const existingMembership = await membershipRepository.findByOrgAndUser(orgId, invitee._id);
  if (existingMembership) throw ApiError.conflict('This person is already a member of this organization');

  const membership = await membershipRepository.create({
    orgId,
    userId: invitee._id,
    role,
    status: 'invited',
    invitedBy: invitedByUserId,
  });

  await auditService.record(orgId, invitedByUserId, 'member.invited', { targetType: 'Membership', targetId: membership._id, metadata: { email, role } });

  // The membership exists now. Nothing about the notification email may turn a
  // successful invite into an error, including these two lookups.
  try {
    const [org, inviter] = await Promise.all([organizationRepository.findById(orgId), userRepository.findById(invitedByUserId)]);
    await sendInviteEmail({ to: email, inviterName: inviter?.name, orgName: org?.name, role });
  } catch (err) {
    logger.error('invite email skipped', { orgId: String(orgId), error: err.message });
  }
}

/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} membershipId
 */
async function removeMember(orgId, actorUserId, membershipId) {
  await membershipRepository.deleteById(membershipId, orgId);
  await auditService.record(orgId, actorUserId, 'member.removed', { targetType: 'Membership', targetId: membershipId });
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
  inviteMember,
  removeMember,
};

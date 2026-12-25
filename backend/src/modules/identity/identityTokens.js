const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const ms = require('ms');
const mongoose = require('mongoose');
const env = require('../../config/env');
const sessionRepository = require('./session.repository');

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
  return jwt.sign({ sub: String(user._id), sid: String(sessionId) }, /** @type {any} */ (env.jwt.accessSecret), /** @type {any} */ ({ ...SIGN_OPTIONS, expiresIn: env.jwt.accessTtl }));
}

// jti makes every refresh token unique even when two are signed in the same second;
// without it a rotation could produce a token identical to the one it replaces.
/**
 * @param {mongoose.Document<unknown, {}, { name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps & { _id: mongoose.Types.ObjectId; } & { __v: number; }, "id"> & mongoose.HydratedDocumentOverrides<{ id: string; }>} user
 * @param {mongoose.Types.ObjectId} sessionId
 */
function signRefreshToken(user, sessionId) {
  return jwt.sign({ sub: String(user._id), sid: String(sessionId), jti: crypto.randomUUID() }, /** @type {any} */ (env.jwt.refreshSecret), /** @type {any} */ ({ ...SIGN_OPTIONS, expiresIn: env.jwt.refreshTtl }));
}

const refreshExpiry = () => new Date(Date.now() + ms(/** @type {any} */ (env.jwt.refreshTtl)));
const labelOf = (/** @type {any} */ deviceLabel) => String(deviceLabel || '').slice(0, 120);

// Signs a person in on one device: a new Session (its own family) plus the first token pair.
// Several devices can be signed in at once, each with its own session.
/**
 * @param {mongoose.Document<unknown, {}, { name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ name: string; email: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & mongoose.DefaultTimestampProps & { _id: mongoose.Types.ObjectId; } & { __v: number; }, "id"> & mongoose.HydratedDocumentOverrides<{ id: string; }>} user
 * @param {{ deviceLabel?: any }} param1
 * @param {{ session?: import('mongoose').ClientSession }} param2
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
  return { id: String(/** @type {any} */ (user)._id), name: /** @type {any} */ (user).name, email: /** @type {any} */ (user).email, emailVerified: Boolean(/** @type {any} */ (user).emailVerifiedAt), lastOrgId: /** @type {any} */ (user).lastOrgId ? String(/** @type {any} */ (user).lastOrgId) : null };
}

// A real bcrypt hash (cost 12, of a throwaway string) to compare against when the email is
// unknown, so a login attempt costs the same whether or not the account exists (AUTH-02).
// Without it an unknown email returns in microseconds and a known one in about 400 ms.
const DUMMY_PASSWORD_HASH = '$2b$12$QZ.7TBHuUURMULTGtVuCD.FVYPqbHhOFvsbbQMrBaUVVlkvmCQqs2';

module.exports = { BCRYPT_COST, DUMMY_PASSWORD_HASH, hashToken, labelOf, refreshExpiry, signAccessToken, signRefreshToken, startSession, toPublicUser };

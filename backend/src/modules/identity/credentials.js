const sessionRepository = require('./session.repository');
const accountTokenRepository = require('./accountToken.repository');
const bcrypt = require('./passwordHash');
const ApiError = require('../../lib/ApiError');
const userRepository = require('./user.repository');

// Every way back into an account is a credential: a signed-in session, and each unused link sent by mail (verify, reset, change address).
// When the password or the address changes, none of those may outlive the change, so this is the one function that ends them all.
// Callers run it inside the transaction that makes the change, so the change and the end of the old credentials commit together.
/**
 * @param {import('mongoose').Types.ObjectId} userId
 * @param {{ session?: import('mongoose').ClientSession }} options
 */
async function endSessionsAndLinks(userId, { session } = {}) {
  await sessionRepository.revokeAllForUser(userId, { session });
  await accountTokenRepository.invalidateAllUnused(userId, { session });
}

// The version of a person's credentials that a password check was made against (records from before the field count as 0).
/**
 * @param {{ credentialVersion?: number | null } | null | undefined} user
 */
const versionOf = (user) => (user && user.credentialVersion) || 0;

// Everything granted after a password check (a session, a link, an export, a deletion) ends with this, inside the transaction that
// grants it: it writes the person's row and is true only if the password and address are still the ones that were checked. A password
// reset or an email change running at the same moment writes the same row and raises the version, so one of the two loses and
// the grant is refused instead of passing it. (The transaction helper retries the loser, which then sees the new version.)
/**
 * @param {{ _id: import('mongoose').Types.ObjectId | string, credentialVersion?: number | null }} user  the person as they were when the password was checked
 * @param {{ session?: import('mongoose').ClientSession }} options
 */
function stillAsChecked(user, { session } = {}) {
  return userRepository.touchAtVersion(user._id, versionOf(user), { session });
}

const reauthFailed = () => new ApiError(403, 'REAUTH_FAILED', 'That password is not correct.');

// The person proves who they are AGAIN before an export or a deletion: a stolen access token must not be enough. Returns the person as they
// were at the moment of the check, which is what stillAsChecked compares against. One message whether the user is gone or the password is wrong.
/**
 * @param {import('mongoose').Types.ObjectId} userId
 * @param {string} password
 */
async function reauthenticate(userId, password) {
  const user = await userRepository.findById(userId);
  const ok = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!user || !ok) throw reauthFailed();
  return user;
}

module.exports = { endSessionsAndLinks, versionOf, stillAsChecked, reauthenticate, reauthFailed };

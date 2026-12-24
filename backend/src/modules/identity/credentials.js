const sessionRepository = require('./session.repository');
const accountTokenRepository = require('./accountToken.repository');

// Every way back into an account is a credential: a signed-in session, and each unused link sent by mail (verify, reset, change address).
// When the password or the address changes, none of those may outlive the change, so this is the one function that ends them all.
// Callers run it inside the transaction that makes the change, so the change and the end of the old credentials commit together.
/**
 * @param {any} userId
 * @param {{ session?: any }} options
 */
async function endSessionsAndLinks(userId, { session } = {}) {
  await sessionRepository.revokeAllForUser(userId, { session });
  await accountTokenRepository.invalidateAllUnused(userId, { session });
}

module.exports = { endSessionsAndLinks };

const userRepository = require('../identity/user.repository');

// The names of accounts, to be masked wherever they appear in a resume's structured text (audit round 2, M1): a resume written by hand
// has no name line at the top, so the account's name is the only way to know it. Reads only the name of the ids it is given; every caller
// takes the ids from a row it has already read for the right tenant (a resume's owner, an application's candidate, the caller).
/**
 * @param {any[]} userIds
 * @returns {Promise<Map<string, string[]>>} user id -> [name]
 */
async function namesByUserId(userIds) {
  const ids = [...new Set(userIds.filter(Boolean).map(String))];
  if (ids.length === 0) return new Map();
  const users = await userRepository.findNamesByIds(ids);
  return new Map(users.filter((u) => typeof u.name === 'string' && u.name.trim() !== '').map((u) => [String(u._id), [u.name]]));
}

module.exports = { namesByUserId };

// User search text becomes a MongoDB regular expression for job titles. Used raw, a
// pattern like `(a+)+$` forces a slow scan, `c++` is an invalid expression (a 500),
// and `.*` matches everything (SEC-07). The input is searched for literally.
const MAX_SEARCH_LENGTH = 100;

const REGEX_SPECIAL_CHARACTERS = /[.*+?^${}()|[\]\\]/g;

/** @param {string} text */
function escapeRegex(text) {
  return String(text).replace(REGEX_SPECIAL_CHARACTERS, '\\$&');
}

// A `{ $regex, $options }` filter for a case-insensitive substring match.
/** @param {string} search */
function titleSearchFilter(search) {
  return { $regex: escapeRegex(String(search).slice(0, MAX_SEARCH_LENGTH)), $options: 'i' };
}

module.exports = { escapeRegex, titleSearchFilter, MAX_SEARCH_LENGTH };

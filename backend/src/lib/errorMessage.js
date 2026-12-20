// What a catch clause caught can be anything, not only an Error. The message of it, never throwing: an Error or an error-shaped object gives its
// `message`, anything else its string form.
/**
 * @param {unknown} err
 * @returns {string}
 */
function errorMessage(err) {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string') return err.message;
  return String(err);
}

module.exports = { errorMessage };

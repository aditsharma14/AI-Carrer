const NAME = '[NAME]';
const YEAR = '[YEAR]';
const EMAIL = '[EMAIL]';
const URL_TOKEN = '[URL]';
// --- character helpers (code points, not UTF-16 units; ASCII-only case folding so both languages agree) ---
const isUpper = (/** @type {string} */ ch) => ch !== ch.toLowerCase() && ch === ch.toUpperCase();
const isLetter = (/** @type {string} */ ch) => ch.toLowerCase() !== ch.toUpperCase();
const isDigit = (/** @type {string} */ ch) => ch >= '0' && ch <= '9';
const isWordChar = (/** @type {string} */ ch) => isLetter(ch) || isDigit(/** @type {any} */ (ch)) || ch === '_';
const foldAscii = (/** @type {string} */ s) => s.replace(/[A-Z]/g, (/** @type {string} */ c) => String.fromCharCode(c.charCodeAt(0) + 32));
const TRIM = ' \t\r\u00a0\ufeff';
/**
 * @param {any} s
 */
function trim(s) {
  let a = 0;
  let b = s.length;
  while (a < b && TRIM.includes(s[a])) a++;
  while (b > a && TRIM.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

// --- contact details that spell a name ---------------------------------------------------------------------
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const PROFILE_URL_RE = /(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com|github\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|gitlab\.com)\/[A-Za-z0-9_\-./%]+/gi;

module.exports = { EMAIL, EMAIL_RE, NAME, PROFILE_URL_RE, TRIM, URL_TOKEN, YEAR, foldAscii, isDigit, isLetter, isUpper, isWordChar, trim };

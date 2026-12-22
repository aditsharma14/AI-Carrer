// Phone numbers and street addresses. Neither can change what a resume is worth, and both identify a person
// (audit round 1, finding M5: they reached the model and the embedder untouched). They are masked in the same
// places the name is, and in every text sent to a provider that does not need them.
//
// Deliberately narrow, like the rest of masking: a missed number is a miss, a masked year or skill would be a bug.
// What it leaves alone, on purpose: the city and the state (the lab measured them as signal, not noise, see
// maskAttributes.js), postal codes with letters (UK style) and 4-digit codes, numbers written as words, and numbers
// separated by spaces only (they read like lists of years or quantities).
// The Python port is ai_service/src/ai_service/capabilities/masking_contact.py (held to these outputs by the masking golden).
// No \b, \w or \p in a rule: the two regex engines disagree on those.
const { foldAscii, isDigit, isLetter, isUpper, trim } = require('./maskChars');

const PHONE = '[PHONE]';
const ADDRESS = '[ADDRESS]';

// --- phone numbers -----------------------------------------------------------------------------------------
const PHONE_RE = /[+(]?[0-9]+(?:[ .)(-]{1,2}[0-9]+)*/g;
const INSIDE_WORD_BEFORE = '@/_#$';
const INSIDE_WORD_AFTER = '@/_%';

/**
 * @param {string} ch
 */
const isAlnum = (ch) => isLetter(ch) || isDigit(ch);

/**
 * @typedef {{ groups: string[], digits: number, plus: boolean, paren: boolean, dash: boolean, dot: boolean }} PhoneShape
 */
const isYearGroup = (/** @type {string} */ g) => g.length === 4 && (g.startsWith('19') || g.startsWith('20'));
// Shapes that have enough digits but are not a phone number. Each is a predicate on the shape of the match.
/** @type {Array<(f: PhoneShape) => boolean>} */
const NOT_A_PHONE = [
  (f) => !f.plus && !f.paren && !f.dash && !f.dot, // spaces only: a list of years or quantities
  (f) => f.groups.length < 2 && !f.plus,
  (f) => f.dot && !f.plus && !f.paren && !f.dash && f.groups.length > 4, // 1.2.3.4.5.6.7.8.9, a version
  (f) => !f.plus && !f.paren && Boolean(f.groups[0]) && f.groups[0].length <= 3 && f.groups.slice(1).every((g) => g.length === 3), // 1.234.567.890
  (f) => !f.plus && !f.paren && f.groups.every(isYearGroup), // 2015-2019-2021
];

/**
 * @param {string} m
 */
function looksLikePhone(m) {
  const groups = m.match(/[0-9]+/g) || [];
  const digits = groups.reduce((n, g) => n + g.length, 0);
  /** @type {PhoneShape} */
  const shape = { groups, digits, plus: m[0] === '+', paren: m.includes('('), dash: m.includes('-'), dot: m.includes('.') };
  if (digits < 7 || digits > 15) return false;
  if (groups.length === 2 && groups[0].length === 3 && groups[1].length === 4 && (shape.dash || shape.dot)) return true; // 555-0143
  if (digits < 9) return false;
  return !NOT_A_PHONE.some((rule) => rule(shape));
}

/**
 * @param {string} text
 */
function maskPhones(text) {
  return text.replace(PHONE_RE, (/** @type {string} */ m, /** @type {number} */ off) => {
    const before = off > 0 ? text[off - 1] : '';
    const after = off + m.length < text.length ? text[off + m.length] : '';
    // a number that starts with + or ( is masked even right after a digit: the first pass would otherwise leave it, and the second would not (idempotence)
    if (before && ((isAlnum(before) && m[0] !== '+' && m[0] !== '(') || INSIDE_WORD_BEFORE.includes(before))) return m;
    if (after && (isAlnum(after) || INSIDE_WORD_AFTER.includes(after))) return m;
    return looksLikePhone(m) ? PHONE : m;
  });
}

// --- street addresses --------------------------------------------------------------------------------------
const STREET_WORDS = new Set([
  'street', 'st', 'road', 'rd', 'avenue', 'ave', 'lane', 'ln', 'drive', 'dr', 'boulevard', 'blvd', 'highway', 'hwy',
  'rue', 'via', 'calle', 'avenida', 'rua', 'strada',
]);
const STREET_SUFFIXES = ['straße', 'strasse', 'gasse', 'allee', 'platz'];
const SEGMENT_BREAK = /([,|•·;])/;

/**
 * @param {string} w
 */
function stripDots(w) {
  let s = w;
  while (s.endsWith('.')) s = s.slice(0, -1);
  return s;
}

/**
 * @param {string} w
 */
function isHouseNumber(w) {
  if (!/^[0-9]+[A-Za-z]?$/.test(w)) return false;
  const n = w.replace(/[A-Za-z]$/, '').length;
  return n >= 1 && n <= 5;
}

/**
 * @param {string} w
 */
function isStreetWord(w) {
  const f = foldAscii(stripDots(w));
  return STREET_WORDS.has(f) || STREET_SUFFIXES.some((s) => f.length > s.length && f.endsWith(s));
}

/**
 * @param {string[]} words
 */
function isStreetSegment(words) {
  if (words.length < 2 || words.length > 8) return false;
  const streets = words.map((w, i) => (isStreetWord(w) ? i : -1)).filter((i) => i >= 0);
  const numbers = words.map((w, i) => (isHouseNumber(w) ? i : -1)).filter((i) => i >= 0);
  return streets.some((s) => numbers.some((n) => (n < s && s - n <= 5) || (n > s && n - s <= 2)));
}

/**
 * @param {string[]} spoken
 */
function isPostalSegment(spoken) {
  if (spoken.length < 2 || spoken.length > 5) return false;
  const words = spoken.map((/** @type {string} */ w) => stripDots(w)); // "IL 62704." at the end of a sentence
  const codes = words.filter((/** @type {string} */ w) => /^(?:[0-9]{5,6}|[0-9]{5}-[0-9]{4})$/.test(w));
  if (codes.length !== 1) return false;
  if (words.some((/** @type {string} */ w) => w !== codes[0] && /[0-9]/.test(w))) return false;
  return words.every((/** @type {string} */ w) => w === codes[0] || (w.length === 2 && isUpper(w[0]) && isUpper(w[1])) || isUpper(w[0]));
}

/**
 * @param {string} segment
 */
function isAddressSegment(segment) {
  const words = trim(segment).split(' ').filter(Boolean);
  return isStreetSegment(words) || isPostalSegment(words);
}

/**
 * @param {string} line
 */
function maskAddressLine(line) {
  const parts = line.split(SEGMENT_BREAK);
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    if (!isAddressSegment(parts[i])) continue;
    const core = trim(parts[i]);
    const lead = parts[i].indexOf(core);
    parts[i] = parts[i].slice(0, lead) + ADDRESS + parts[i].slice(lead + core.length);
    changed = true;
  }
  return changed ? parts.join('') : line;
}

/**
 * @param {string} text
 */
function maskAddresses(text) {
  return text.split('\n').map(maskAddressLine).join('\n');
}

/**
 * @param {string} text
 */
function maskContactDetails(text) {
  return maskAddresses(maskPhones(text));
}

module.exports = { maskContactDetails, maskPhones, maskAddresses, PHONE, ADDRESS };

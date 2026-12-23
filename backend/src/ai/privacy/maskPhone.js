// Phone numbers (audit round 1 finding M5; round 2 added bare 10-digit mobiles, national formats and non-ASCII digits). They identify a
// person and cannot change what a resume is worth. Deliberately narrow, like the rest of masking: a missed number is a miss, a masked
// year, salary, score or version number would be a bug. Left alone on purpose: numbers written as words, and numbers that read like
// lists of years or quantities. The Python port is ai_service/src/ai_service/capabilities/masking_phone.py (held to these outputs by
// the masking golden). No \b, \w or \p in a rule: the two regex engines disagree on those.
const { foldAscii, isDigit, isLetter } = require('./maskChars');

const PHONE = '[PHONE]';

// --- phone numbers -----------------------------------------------------------------------------------------
const PHONE_RE = /[+(]?[0-9]+(?:[ .)(-]{1,2}[0-9]+)*/g;
const INSIDE_WORD_BEFORE = '@/_#$';
const INSIDE_WORD_AFTER = '@/_%';
// Decimal digits of other scripts (Arabic-Indic, Devanagari, Bengali, ... and full-width) are read as the ASCII digit they stand for.
// Every one is a single UTF-16 unit, so offsets in the folded text are offsets in the original.
const OTHER_DIGITS = /[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0a66-\u0a6f\u0ae6-\u0aef\u0b66-\u0b6f\u0be6-\u0bef\u0c66-\u0c6f\u0ce6-\u0cef\u0d66-\u0d6f\u0e50-\u0e59\u0ed0-\u0ed9\u0f20-\u0f29\u1040-\u1049\uff10-\uff19]/g;
const OTHER_ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0xff10];
// A word just before a number that says it is a telephone number: with one, a shorter number (7 digits) is taken for a phone.
const PHONE_LABELS = ['tel', 'telephone', 'phone', 'ph', 'mobile', 'mob', 'cell', 'call', 'whatsapp', 'contact', 'fax', 'home', 'office', 'work', 'dial'];

/**
 * @param {string} text
 */
function foldDigits(text) {
  return text.replace(OTHER_DIGITS, (ch) => {
    const code = ch.charCodeAt(0);
    const zero = OTHER_ZEROS.find((z) => code >= z && code < z + 10) ?? code;
    return String.fromCharCode(48 + code - zero);
  });
}

/**
 * @param {string} ch
 */
const isAlnum = (ch) => isLetter(ch) || isDigit(ch);

/**
 * @param {string} text
 * @param {number} off
 */
function hasPhoneLabel(text, off) {
  const head = foldAscii(text.slice(Math.max(0, off - 20), off)).replace(/[ \t:.()–-]+$/, '');
  return PHONE_LABELS.some((w) => head.endsWith(w) && !isLetter(head[head.length - w.length - 1] || ''));
}

/**
 * @typedef {{ groups: string[], digits: number, plus: boolean, paren: boolean, dash: boolean, dot: boolean }} PhoneShape
 */
const isYearGroup = (/** @type {string} */ g) => g.length === 4 && (g.startsWith('19') || g.startsWith('20'));
// Shapes that have enough digits but are not a phone number. Each is a predicate on the shape of the match.
/** @type {Array<(f: PhoneShape) => boolean>} */
const NOT_A_PHONE = [
  (f) => !f.plus && !f.paren && !f.dash && !f.dot, // spaces only: a list of years or quantities (a spaced national number is accepted before this)
  (f) => f.groups.length < 2 && !f.plus,
  (f) => f.dot && !f.plus && !f.paren && !f.dash && f.groups.length > 4, // 1.2.3.4.5.6.7.8.9, a version
  (f) => !f.plus && !f.paren && Boolean(f.groups[0]) && f.groups[0].length <= 3 && f.groups.slice(1).every((g) => g.length === 3), // 1.234.567.890
  (f) => !f.plus && !f.paren && f.groups.every(isYearGroup), // 2015-2019-2021
];
const MOBILE_START = '6789';

// One run of digits written without a separator: an Indian mobile (10 digits starting 6 to 9, 11 with the trunk 0, 12 with 91).
/**
 * @param {PhoneShape} f
 */
function isBareMobile(f) {
  if (f.groups.length !== 1 || f.plus) return false;
  const g = f.groups[0];
  if (f.digits === 10) return MOBILE_START.includes(g[0]);
  if (f.digits === 11) return g[0] === '0' && MOBILE_START.includes(g[1]);
  return f.digits === 12 && g.startsWith('91') && MOBILE_START.includes(g[2]);
}

// A national number written in groups with spaces only: one that starts with the trunk 0 and has 9 to 12 digits, or two or three
// groups of 10 or 11 digits in all, none of them a year (a list of years or quantities has none of these shapes).
/**
 * @param {PhoneShape} f
 */
function isSpacedNational(f) {
  if (f.plus || f.paren || f.dash || f.dot || f.groups.some(isYearGroup)) return false;
  if (f.groups[0].startsWith('0')) return f.digits >= 9 && f.digits <= 12;
  const rest = f.groups.slice(1);
  return f.groups.length <= 3 && rest.length >= 1 && f.digits >= 10 && f.digits <= 11 && f.groups[0].length >= 2 && rest.every((g) => g.length >= 3);
}

/**
 * @param {string} m
 * @param {boolean} labelled
 */
function looksLikePhone(m, labelled) {
  const groups = m.match(/[0-9]+/g) || [];
  const digits = groups.reduce((n, g) => n + g.length, 0);
  /** @type {PhoneShape} */
  const shape = { groups, digits, plus: m[0] === '+', paren: m.includes('('), dash: m.includes('-'), dot: m.includes('.') };
  if (digits < 7 || digits > 15) return false;
  if (groups.length === 2 && groups[0].length === 3 && groups[1].length === 4 && (shape.dash || shape.dot)) return true; // 555-0143
  if (labelled && !groups.every(isYearGroup)) return true; // "Tel: 555 0143"
  if (digits < 9) return false;
  if (isBareMobile(shape) || isSpacedNational(shape)) return true;
  return !NOT_A_PHONE.some((rule) => rule(shape));
}

// A bare run of digits is a quantity, not a phone, when it is not labelled and a currency or a counted noun sits next to it: "8500000000 rows",
// "7500000000 INR", "INR 7500000000", "$9000000000". Real content wins over a masked number: a missed phone is a miss, a changed GMV is a bug.
const CURRENCY_WORDS = ['inr', 'usd', 'eur', 'gbp', 'rs', 'cad', 'aud', 'jpy', 'cny', 'sgd', 'aed', 'rupees', 'dollars', 'euros', 'crore', 'lakh'];
const PHONE_CONNECTORS = ['or', 'and', 'anytime', 'after', 'before', 'between', 'on', 'at', 'daily', 'only', 'any', 'all', 'during', 'till', 'until', 'if', 'then', 'also', 'for', 'to', 'from', 'whatsapp', 'preferred', 'mobile', 'cell', 'office', 'home', 'work', 'is', 'in', 'ext'];
/**
 * @param {string} text
 * @param {number} off
 * @param {number} end
 */
function isQuantity(text, off, end) {
  const next = /^[ \t]+([A-Za-z]+)(?![A-Za-z0-9])/.exec(text.slice(end, end + 30));
  if (next) {
    const w = next[1];
    if (CURRENCY_WORDS.includes(foldAscii(w))) return true;
    if (w[0] >= 'a' && w[0] <= 'z' && !PHONE_CONNECTORS.includes(w)) return true;
  }
  const head = text.slice(Math.max(0, off - 8), off);
  if (/[$\u20b9\u00a3\u20ac][ \t]*$/.test(head)) return true;
  const word = /([A-Za-z]+)[ \t]+$/.exec(head);
  return word !== null && CURRENCY_WORDS.includes(foldAscii(word[1]));
}

/**
 * @param {string} text
 */
function maskPhones(text) {
  const folded = foldDigits(text);
  let out = '';
  let last = 0;
  for (const found of folded.matchAll(PHONE_RE)) {
    const m = found[0];
    const off = /** @type {number} */ (found.index);
    const before = off > 0 ? folded[off - 1] : '';
    const after = off + m.length < folded.length ? folded[off + m.length] : '';
    // a number that starts with + or ( is masked even right after a digit: the first pass would otherwise leave it, and the second would not (idempotence)
    if (before && ((isAlnum(before) && m[0] !== '+' && m[0] !== '(') || INSIDE_WORD_BEFORE.includes(before))) continue;
    if (after && (isAlnum(after) || INSIDE_WORD_AFTER.includes(after))) continue;
    const labelled = hasPhoneLabel(folded, off);
    if (!labelled && /^[0-9]{10,12}$/.test(m) && isQuantity(folded, off, off + m.length)) continue;
    if (!looksLikePhone(m, labelled)) continue;
    out += text.slice(last, off) + PHONE;
    last = off + m.length;
  }
  return out + text.slice(last);
}

module.exports = { maskPhones, foldDigits, PHONE };

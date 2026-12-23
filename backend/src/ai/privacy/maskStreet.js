// The street-word basics of the address masker (maskAddress.js): the word lists, house numbers, and which number belongs to which street word.
const { foldAscii, isUpper } = require('./maskChars');

const STREET_WORDS = new Set([
  'street', 'st', 'road', 'rd', 'avenue', 'ave', 'lane', 'ln', 'drive', 'dr', 'boulevard', 'blvd', 'highway', 'hwy',
  'rue', 'via', 'calle', 'avenida', 'rua', 'strada',
  'terrace', 'ter', 'place', 'pl', 'court', 'ct', 'way', 'close', 'crescent', 'cres', 'row', 'square', 'sq', 'loop', 'circle', 'cir',
  'parkway', 'pkwy', 'trail', 'alley', 'mews', 'gardens', 'gdns', 'grove', 'plaza',
]);
// Words that are also ordinary words: a number must sit right before them, with only capitalised words between ("1 Infinite Loop").
const COMMON_STREET_WORDS = new Set([
  'terrace', 'ter', 'place', 'pl', 'court', 'ct', 'way', 'close', 'crescent', 'cres', 'row', 'square', 'sq', 'loop', 'circle', 'cir',
  'parkway', 'pkwy', 'trail', 'alley', 'mews', 'gardens', 'gdns', 'grove', 'plaza',
]);
// Street words that come BEFORE the street's name, so the house number may follow a longer name ("Calle de Alcalá 120").
const NAME_AFTER_STREET_WORDS = new Set(['rue', 'via', 'calle', 'avenida', 'rua', 'strada']);
const STREET_SUFFIXES = ['straße', 'strasse', 'gasse', 'allee', 'platz'];
const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);
const MAX_SEGMENT_WORDS = 8;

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
  const m = /^([0-9]+)(?:[/-][0-9A-Za-z]{1,3})?[A-Za-z]?$/.exec(w);
  return m !== null && m[1].length >= 1 && m[1].length <= 5;
}
const isYearLike = (/** @type {string} */ w) => /^(?:19|20)[0-9]{2}$/.test(w);

/**
 * @param {string} w
 */
function isStreetWord(w) {
  const f = foldAscii(stripDots(w));
  return STREET_WORDS.has(f) || STREET_SUFFIXES.some((s) => f.length > s.length && f.endsWith(s));
}

// Is the number at index n the house number of the street word at index s? (`strict`: a year is not a house number)
/**
 * @param {string[]} words
 * @param {number} s
 * @param {number} n
 * @param {boolean} strict
 */
function numberBelongsToStreet(words, s, n, strict) {
  if (strict && isYearLike(words[n])) return false;
  const word = foldAscii(stripDots(words[s]));
  if (n < s) {
    if (!COMMON_STREET_WORDS.has(word)) return s - n <= 5;
    return s - n <= 3 && words.slice(n + 1, s).every((w) => w !== '' && isUpper([...w][0]));
  }
  if (COMMON_STREET_WORDS.has(word) || isYearLike(words[n])) return false;
  return n - s <= (NAME_AFTER_STREET_WORDS.has(word) ? 3 : 2);
}

/**
 * @param {string[]} words
 */
function isStreetSegment(words) {
  if (words.length < 2 || words.length > MAX_SEGMENT_WORDS) return false;
  const streets = words.map((w, i) => (isStreetWord(w) ? i : -1)).filter((i) => i >= 0);
  const numbers = words.map((w, i) => (isHouseNumber(w) ? i : -1)).filter((i) => i >= 0);
  return streets.some((s) => numbers.some((n) => numberBelongsToStreet(words, s, n, false)));
}

module.exports = { STREET_WORDS, COMMON_STREET_WORDS, DIRECTIONS, MAX_SEGMENT_WORDS, stripDots, isHouseNumber, isYearLike, isStreetWord, numberBelongsToStreet, isStreetSegment };

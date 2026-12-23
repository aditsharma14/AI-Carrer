// Street addresses (audit round 1 finding M5; round 2 added unit, plot and house-number forms, post boxes and longer sentences). The city and
// the state are left alone on purpose (the lab measured them as signal, not noise, see maskAttributes.js), as are postal codes with letters
// (UK style) and 4-digit codes. The Python port is ai_service/src/ai_service/capabilities/masking_address.py (held to these outputs by the
// masking golden). No \b, \w or \p in a rule: the two regex engines disagree on those.
const { foldAscii, isUpper, trim } = require('./maskChars');
const { DIRECTIONS, MAX_SEGMENT_WORDS, stripDots, isHouseNumber, isYearLike, isStreetWord, isStreetSegment } = require('./maskStreet');
const { addressSpans, maskLongSegment, NAME_PARTICLES } = require('./maskSpans');

const ADDRESS = '[ADDRESS]';

// --- street addresses --------------------------------------------------------------------------------------
const UNIT_WORDS = new Set(['flat', 'apt', 'apartment', 'unit', 'suite', 'ste', 'plot', 'door', 'floor', 'block', 'sector', 'room', 'house', 'no', 'hno', 'h.no', 'dno', 'd.no']);
// A house label with a compound number ("H.No. 12-3/4", "D.No 5-9-12") is an address by itself when a locality follows it.
const HOUSE_LABELS = new Set(['house', 'hno', 'h.no', 'dno', 'd.no', 'door']);
const SEGMENT_BREAK = /([,|•·;])/;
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

// "PO Box 4821", "P.O. Box 12345": a mailing address by itself.
/**
 * @param {string[]} words
 */
function isPostBox(words) {
  return words.length === 3 && ['po', 'p.o'].includes(foldAscii(stripDots(words[0]))) && foldAscii(words[1]) === 'box' && /^[0-9]+$/.test(words[2]);
}

// "Flat 302", "House No. 7": the unit inside a building. It is NOT masked by itself (a flat number locates no one); it only tells that
// a street name next to it is part of an address.
/**
 * @param {string[]} words
 */
function isUnitSegment(words) {
  if (words.length < 2 || words.length > 4) return false;
  const isUnitWord = (/** @type {string} */ w) => UNIT_WORDS.has(foldAscii(stripDots(w)));
  return isUnitWord(words[0]) && words.slice(1, -1).every(isUnitWord) && isHouseNumber(words[words.length - 1]);
}

// "42" on its own between commas: a house number when a bare street segment follows ("42, MG Road, Bengaluru").
/**
 * @param {string[]} words
 */
const isPlainNumberSegment = (words) => words.length === 1 && /^[0-9]{1,5}$/.test(words[0]) && !isYearLike(words[0]);

/**
 * @param {string[]} words
 */
function isCompoundHouseSegment(words) {
  return words.length >= 2 && HOUSE_LABELS.has(foldAscii(stripDots(words[0]))) && /^[0-9]+(?:[/-][0-9A-Za-z]{1,3}){1,3}$/.test(words[words.length - 1]);
}

// "12/B", "221B", "7-4": a house number that stands in a segment of its own ("12/B, Gandhi Road"). A plain number does not count.
/**
 * @param {string[]} words
 */
const isHouseOnlySegment = (words) => words.length === 1 && isHouseNumber(words[0]) && /[/A-Za-z-]/.test(words[0]);

// "MG Road", "Gandhi Road": capitalised words ending in a street word, no number. Masked only next to something that is an address.
/**
 * @param {string[]} words
 */
function isBareStreetSegment(words) {
  if (words.length < 2 || words.length > 4 || !isStreetWord(words[words.length - 1])) return false;
  return words.every((w) => isUpper([...w][0]) && !/[0-9]/.test(w));
}

const isNumberish = (/** @type {string} */ w) => /^[0-9][0-9/-]*[A-Za-z]?[.,]?$/.test(w);

// Every word outside the street word and its house number is a unit word, a number, a direction or a capitalised name (city, state):
// then the whole segment is an address. Anything else (a verb before it, a lowercase noun after it) makes it a sentence.
/**
 * @param {string[]} words
 */
function isWholeAddress(words) {
  const spans = addressSpans(words, false);
  if (spans.length !== 1) return false;
  const [lo, hi] = spans[0];
  const unit = (/** @type {string} */ w) => UNIT_WORDS.has(foldAscii(stripDots(w))) || isNumberish(w);
  const after = (/** @type {string} */ w) => unit(w) || DIRECTIONS.has(foldAscii(stripDots(w))) || NAME_PARTICLES.has(foldAscii(w)) || isUpper([...w][0]);
  return words.slice(0, lo).every((w) => unit(w) || w.endsWith(':')) && words.slice(hi + 1).every(after);
}

/**
 * @param {string} segment
 */
function isAddressSegment(segment) {
  const words = trim(segment).split(' ').filter(Boolean);
  return (isStreetSegment(words) && isWholeAddress(words)) || isPostalSegment(words) || isPostBox(words);
}

/**
 * @param {string} segment
 */
function segmentKind(segment) {
  if (isAddressSegment(segment)) return 'address';
  const words = trim(segment).split(' ').filter(Boolean);
  if (words.length > MAX_SEGMENT_WORDS || isStreetSegment(words)) return 'long';
  if (isUnitSegment(words)) return 'unit';
  if (isHouseOnlySegment(words)) return 'house';
  if (isPlainNumberSegment(words)) return 'num';
  if (isCompoundHouseSegment(words)) return 'compound';
  return isBareStreetSegment(words) ? 'bare' : '';
}

/**
 * @param {string} segment
 */
function replaceCore(segment) {
  const core = trim(segment);
  const lead = segment.indexOf(core);
  return segment.slice(0, lead) + ADDRESS + segment.slice(lead + core.length);
}

/**
 * @param {string} segment
 * @param {string[]} kinds
 * @param {number} k
 */
function maskSegment(segment, kinds, k) {
  const kind = kinds[k];
  if (kind === 'address') return replaceCore(segment);
  if (kind === 'long') return maskLongSegment(segment);
  const near = (/** @type {number} */ reach, /** @type {string[]} */ wanted) => kinds.slice(Math.max(0, k - reach), k + reach + 1).some((x, j) => j + Math.max(0, k - reach) !== k && wanted.includes(x));
  if (kind === 'bare' && (near(2, ['address', 'unit', 'house']) || kinds[k - 1] === 'num')) return replaceCore(segment);
  if (kind === 'house' && near(1, ['bare'])) return replaceCore(segment);
  if (kind === 'num' && kinds[k + 1] === 'bare') return replaceCore(segment);
  if (kind === 'unit' && near(1, ['unit'])) return replaceCore(segment);
  if (kind === 'compound' && kinds[k + 1] !== undefined) return replaceCore(segment);
  return segment;
}

/**
 * @param {string} line
 */
function maskAddressLine(line) {
  const parts = line.split(SEGMENT_BREAK);
  const kinds = parts.filter((_, i) => i % 2 === 0).map(segmentKind);
  let changed = false;
  kinds.forEach((_, k) => {
    const masked = maskSegment(parts[k * 2], kinds, k);
    if (masked !== parts[k * 2]) {
      parts[k * 2] = masked;
      changed = true;
    }
  });
  return changed ? parts.join('') : line;
}

/**
 * @param {string} text
 */
function maskAddresses(text) {
  return text.split('\n').map(maskAddressLine).join('\n');
}

module.exports = { maskAddresses, ADDRESS };

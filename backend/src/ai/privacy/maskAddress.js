// Street addresses (audit round 1 finding M5; round 2 added unit, plot and house-number forms, post boxes and longer sentences). The city and
// the state are left alone on purpose (the lab measured them as signal, not noise, see maskAttributes.js), as are postal codes with letters
// (UK style) and 4-digit codes. The Python port is ai_service/src/ai_service/capabilities/masking_address.py (held to these outputs by the
// masking golden). No \b, \w or \p in a rule: the two regex engines disagree on those.
const { foldAscii, isUpper, trim } = require('./maskChars');

const ADDRESS = '[ADDRESS]';

// --- street addresses --------------------------------------------------------------------------------------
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
const UNIT_WORDS = new Set(['flat', 'apt', 'apartment', 'unit', 'suite', 'ste', 'plot', 'door', 'floor', 'block', 'sector', 'room', 'house', 'no', 'hno', 'h.no', 'dno', 'd.no']);
// A house label with a compound number ("H.No. 12-3/4", "D.No 5-9-12") is an address by itself when a locality follows it.
const HOUSE_LABELS = new Set(['house', 'hno', 'h.no', 'dno', 'd.no', 'door']);
const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']);
// A street word inside a sentence is an address only after a cue ("lives at 12 Baker Street") and before the end of the clause, a
// connector or a capitalised word (the city). "Led 5 Google Drive integrations" has neither, so it is left alone (closing pass).
const CUE_WORDS = new Set([
  'at', 'on', 'in', 'to', 'from', 'near', 'address', 'lives', 'live', 'living', 'located', 'off', 'behind', 'opposite', 'beside', 'by', 'of', 'c/o',
  'moved', 'relocated', 'shipped', 'send', 'sent', 'reside', 'resides', 'residing', 'based', 'visit', 'visited',
]);
const CONNECTOR_WORDS = new Set([
  'and', 'in', 'near', 'on', 'at', 'to', 'for', 'or', 'with', 'the', 'from', 'is', 'was', 'since', 'until', 'by', 'off', 'next', 'opposite', 'behind',
]);
// Lowercase particles inside a street name ("Rue de la Paix").
const NAME_PARTICLES = new Set(['de', 'la', 'le', 'del', 'du', 'des', 'di', 'da', 'el', 'los', 'las', 'von', 'van']);
const SEGMENT_BREAK = /([,|•·;])/;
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

// In a segment too long to be one address (a sentence), the street word with its house number and a trailing direction (NW).
/**
 * @param {string[]} words
 * @returns {Array<[number, number]>}
 */
function addressSpans(words, strict = true) {
  /** @type {Array<[number, number]>} */
  const spans = [];
  words.forEach((w, s) => {
    if (!isStreetWord(w)) return;
    const near = words.map((x, n) => (isHouseNumber(x) && numberBelongsToStreet(words, s, n, strict) ? n : -1)).filter((n) => n >= 0);
    if (near.length === 0) return;
    const n = near.reduce((a, b) => (Math.abs(a - s) <= Math.abs(b - s) ? a : b));
    let end = Math.max(n, s);
    if (end + 1 < words.length && DIRECTIONS.has(foldAscii(stripDots(words[end + 1])))) end += 1;
    spans.push([Math.min(n, s), end]);
  });
  return spans.sort((a, b) => a[0] - b[0]).reduce((/** @type {Array<[number, number]>} */ merged, span) => {
    const last = merged[merged.length - 1];
    if (last && span[0] <= last[1] + 1) last[1] = Math.max(last[1], span[1]);
    else merged.push([span[0], span[1]]);
    return merged;
  }, []);
}

// Does the span [a, b] read as an address inside a sentence: a cue (or the start) before it, the end, a connector or a name after it?
/**
 * @param {string[]} words
 * @param {[number, number]} span
 */
function spanReadsAsAddress(words, span) {
  const [a, b] = span;
  const prior = a === 0 ? '' : foldAscii(words[a - 1]).toLowerCase();
  // "and" cues only a street word that is not also an ordinary word ("and 350 5th Avenue", not "and 3 Drive connectors")
  const plain = prior === 'and' && !words.slice(a, b + 1).some((w) => COMMON_STREET_WORDS.has(foldAscii(stripDots(w))));
  // a full name right before it ("Priya Menon 9 Mill Road Cambridge") also stands for a cue
  const named = a >= 2 && isUpper([...words[a - 1]][0]) && isUpper([...words[a - 2]][0]) && !/[0-9]/.test(words[a - 1] + words[a - 2]);
  const cued = a === 0 || plain || named || prior.endsWith(':') || CUE_WORDS.has(prior.replace(/[^a-z/]/g, ''));
  const next = words[b + 1];
  if (!cued) return false;
  if (next === undefined || /[.,;:!?)"']$/.test(words[b])) return true;
  if (CONNECTOR_WORDS.has(foldAscii(next).toLowerCase())) return true;
  // a capitalised word is a city only when the clause then ends or goes on with a name, a number, a connector ("Analytics dashboards" is not)
  const after = words[b + 2];
  if (!isUpper([...next][0])) return false;
  return after === undefined || /[.,;:!?)"']$/.test(next) || /^[0-9]/.test(after) || isUpper([...after][0]) || CONNECTOR_WORDS.has(foldAscii(after).toLowerCase());
}

/**
 * @param {string} segment
 */
function maskLongSegment(segment) {
  const words = segment.split(' ');
  const spans = addressSpans(words.map((w) => w)).filter((span) => spanReadsAsAddress(words, span));
  if (spans.length === 0) return segment;
  const out = [];
  let i = 0;
  while (i < words.length) {
    const span = spans.find((s) => s[0] === i);
    if (!span) {
      out.push(words[i]);
      i += 1;
      continue;
    }
    const tail = /[.;:!?)"']+$/.exec(words[span[1]])?.[0] ?? '';
    out.push(ADDRESS + tail);
    i = span[1] + 1;
  }
  return out.join(' ');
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

// A street word inside a sentence: which words are the address, and whether it reads as one (maskAddress.js). The Python port is masking_address_spans.py.
const { foldAscii, isUpper } = require('./maskChars');
const { COMMON_STREET_WORDS, DIRECTIONS, stripDots, isHouseNumber, isStreetWord, numberBelongsToStreet } = require('./maskStreet');

const ADDRESS = '[ADDRESS]';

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

module.exports = { addressSpans, maskLongSegment, NAME_PARTICLES };

const { SKILLS } = require('../skills/taxonomy');

const { NAME, TRIM, foldAscii, isDigit, isLetter, isUpper, isWordChar, trim } = require('./maskChars');

// --- the header name ---------------------------------------------------------------------------------------
const PARTICLES = new Set(['van', 'von', 'de', 'del', 'der', 'di', 'da', 'bin', 'ibn', 'al', 'el', 'la', 'le', 'du', 'dos', 'das', 'mac']);
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
// Words that make a first line a job title, a section heading, an organisation or a tagline rather than a person.
const NOT_A_NAME = new Set(
  (
    'resume cv curriculum vitae summary profile objective experience education skills contact about me portfolio ' +
    'engineer developer manager analyst scientist designer architect consultant administrator specialist intern lead director officer ' +
    'executive teacher chef cook accountant assistant associate programmer tester sdet qa devops fullstack senior junior staff principal ' +
    'head sous pastry mobile android data machine learning software backend frontend web ui ux ai ml business bi platform site reliability ' +
    'research applied test automation sales account technician coordinator supervisor trainee fresher freelance student graduate ' +
    'labs systems technologies solutions services inc llc ltd corp corporation company group university college institute school ' +
    'academy of and the for at in with'+
    ' ambassador representative advisor adviser clerk operator writer editor agent owner founder partner foods food payments health healthcare retail media travel insurance education logistics analytics bank finance financial consulting enterprises industries holdings partners studio studios works network networks digital cloud'
  ).split(' ')
);
const SKILL_WORDS = new Set(Object.values(SKILLS).flat().concat(Object.keys(SKILLS)).map((s) => foldAscii(s)));
const NAME_PUNCT = new Set(["'", '’', '-', '.']);
const NAME_LABEL = /^(?:full name|candidate name|candidate|name)[ \t]*[:-][ \t]*/i;
const HEADER_DELIMITERS = ['|', '•', '·', ',', '–', '—', ' - ', '(', '\t'];

// Split on runs of spaces and tabs (the Python port uses the regex [ \t]+; a loop here keeps the lint rule against control characters happy).
/**
 * @param {any} s
 */
function splitBlanks(s) {
  const out = [];
  let current = '';
  for (const ch of s) {
    if (ch === ' ' || ch === '\t') {
      if (current) out.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * @param {string} token
 */
function isNameWord(token) {
  if (token.length === 0 || token.length > 25) return false;
  const chars = [...token];
  if (!isUpper(chars[0])) return false;
  if (!chars.every((c) => isLetter(c) || NAME_PUNCT.has(c))) return false;
  const bare = foldAscii(token.endsWith('.') ? token.slice(0, -1) : token);
  if ([...bare].length === 1) return true; // an initial: "S" or "S."
  return !NOT_A_NAME.has(bare) && !SKILL_WORDS.has(bare);
}

/**
 * @param {string | any[]} tokens
 */
function looksLikeName(tokens) {
  const n = tokens.length;
  if (n < 2 || n > 6) return false;
  let words = 0;
  for (let i = 0; i < n; i++) {
    const lower = foldAscii(tokens[i].endsWith('.') ? tokens[i].slice(0, -1) : tokens[i]);
    if (i > 0 && i < n - 1 && PARTICLES.has(lower)) continue;
    if (i === n - 1 && n > 2 && SUFFIXES.has(lower)) continue;
    if (!isNameWord(tokens[i])) return false;
    words++;
  }
  return words >= 2 && words <= 4;
}

// How far down the page a name may sit and still be taken for the header (non-empty lines), and the words that rule out
// the two later-line rules below. The first line keeps the original rule; these only widen it (ADR 0014, R-37).
const LATER_WINDOW = 4;
const TAIL_WINDOW = 3;
const PREPARED_BY = /^prepared by[ \t]*:?[ \t]*/i;
const PLACE_WORDS = new Set(
  (
    'india usa uk uae canada australia germany france singapore netherlands ireland pune mumbai delhi bengaluru bangalore hyderabad chennai ' +
    'kolkata noida gurgaon gurugram ahmedabad jaipur london york francisco california texas karnataka maharashtra telangana tamil nadu ' +
    'kerala gujarat haryana remote hybrid onsite'
  ).split(' ')
);
const SECTION_WORDS = new Set(
  (
    'competencies achievements details history certifications certificates awards projects languages interests hobbies references ' +
    'declaration strengths responsibilities training courses publications technical professional personal core key work career ' +
    'employment open source contributor ' +
    // a line that describes work ("Built APIs") is content, not a name
    'built led managed developed designed created implemented delivered worked wrote ran launched improved reduced increased maintained owned shipped migrated automated'
  ).split(' ')
);
const CREDENTIALS = new Set('phd mba cpa md cfa pmp mtech btech msc bsc mca bca dds rn pe'.split(' '));

// A line that may sit above the name: a document title, a contact line, or a sentence (a tagline). Anything else above a
// later line (a job title, a heading, a company) means that line is content, not a header, so it is not taken for a name.
const PREAMBLE_TITLES = new Set(
  ['resume', 'cv', 'curriculum vitae', 'profile', 'contact', 'contact information', 'contact details', 'personal information', 'personal details', 'summary']
);
/**
 * @param {any} line
 */
function isPreamble(line) {
  const t = trim(line);
  const folded = foldAscii(/** @type {any} */ (t).endsWith(':') ? t.slice(0, -1) : t).toLowerCase();
  if (PREAMBLE_TITLES.has(folded)) return true;
  if (t.includes('@') || folded.includes('http') || folded.includes('www.') || folded.includes('linkedin') || folded.includes('github')) return true;
  let digits = 0;
  for (const ch of t) if (isDigit(ch)) digits++;
  if (digits >= 7) return true;
  return splitBlanks(t).filter((w) => [...w][0] !== undefined && isLetter([...w][0]) && [...w][0] === [...w][0].toLowerCase()).length >= 3;
}

/**
 * @param {string} token
 */
function foldedWord(token) {
  return foldAscii(token.endsWith('.') ? token.slice(0, -1) : token);
}
const hasLower = (/** @type {string} */ token) => [...token].some((c) => isLetter(c) && c === c.toLowerCase() && c !== c.toUpperCase());
const laterOk = (/** @type {any[]} */ tokens) => tokens.every((/** @type {any} */ t) => !PLACE_WORDS.has(foldedWord(t)) && !SECTION_WORDS.has(foldedWord(t)));

/**
 * @param {string | string[]} s
 * @param {boolean} withComma
 */
function earliestDelimiter(s, withComma) {
  let cut = s.length;
  for (const d of HEADER_DELIMITERS) {
    if (d === ',' && !withComma) continue;
    const i = s.indexOf(d);
    if (i >= 0 && i < cut) cut = i;
  }
  return cut;
}

// "Reddy, Sahil" / "Carter, Emily J.": one surname word, a comma, then a given name (and initials) and nothing else.
/**
 * @param {string | any[]} body
 * @param {string | any[]} segment
 */
function surnameFirst(body, segment) {
  if (body[segment.length] !== ',') return null;
  const tokens = splitBlanks(segment);
  if (tokens.length !== 1 || [...tokens[0]].length < 2 || !isNameWord(tokens[0])) return null;
  const rest = body.slice(segment.length + 1);
  const restSegment = trim(rest.slice(0, earliestDelimiter(rest, false)));
  const given = splitBlanks(restSegment);
  if (given.length < 1 || given.length > 3) return null;
  const first = given[0];
  if ([...first].length < 3 || !hasLower(first) || !isNameWord(first)) return null;
  if (!given.slice(1).every((t) => isNameWord(t) && ([...foldedWord(t)].length === 1))) return null;
  if (CREDENTIALS.has(foldedWord(first))) return null;
  if (!laterOk([tokens[0], ...given])) return null;
  const consumed = body.indexOf(restSegment, segment.length + 1) + restSegment.length;
  return { consumed, names: [`${given.join(' ')} ${tokens[0]}`, `${tokens[0]} ${given.join(' ')}`] };
}

// The person's name on one line, or null. `later` is true for any line after the first one looked at.
/**
 * @param {string | any[]} line
 * @param {any} later
 * @param {any} prepared
 */
function nameOnLine(line, later, prepared) {
  // `later` is false for the first line, and for a later line only when every line above it is a title, contact line or sentence.
  let lead = 0;
  while (lead < line.length && TRIM.includes(line[lead])) lead++;
  let body = line.slice(lead);
  let label = '';
  const labelRe = prepared ? PREPARED_BY : NAME_LABEL;
  const labelled = labelRe.exec(body);
  if (prepared && !labelled) return null;
  if (labelled) {
    label = labelled[0];
    body = body.slice(label.length);
  }
  const segment = trim(body.slice(0, earliestDelimiter(body, true)));
  if (segment.length > 60) return null;
  const tokens = splitBlanks(segment);
  if (looksLikeName(tokens) && (!later || label || laterOk(tokens))) {
    return { line: `${line.slice(0, lead)}${label}${NAME}${body.slice(segment.length)}`, names: [tokens.join(' ')] };
  }
  const flipped = surnameFirst(body, trim(body.slice(0, earliestDelimiter(body, true))));
  if (flipped) return { line: `${line.slice(0, lead)}${label}${NAME}${body.slice(flipped.consumed)}`, names: flipped.names };
  return null;
}

// Returns { text, names, end }: the masked text, the person's name(s) ("Sahil Reddy"), and the offset where the masked
// line ends (later repeats of the name are masked after it). names is [] when nothing was found.
/**
 * @param {string} text
 */
function maskHeaderName(text) {
  const lines = text.split('\n');
  /**
   * @type {any[]}
   */
  const nonEmpty = [];
  lines.forEach((/** @type {any} */ l, /** @type {any} */ i) => {
    if (trim(l) !== '') nonEmpty.push(i);
  });
  const attempts = [];
  let preamble = true; // every line looked at so far is a title, contact line or sentence
  nonEmpty.slice(0, LATER_WINDOW).forEach((i, k) => {
    if (k === 0 || preamble) attempts.push([i, k > 0, false]);
    if (!isPreamble(lines[i])) preamble = false;
  });
  for (const i of TAIL_WINDOW > 0 ? nonEmpty.slice(-TAIL_WINDOW) : []) attempts.push([i, true, true]);
  for (const [i, later, prepared] of attempts) {
    const found = nameOnLine(lines[i], later, prepared);
    if (!found) continue;
    lines[i] = found.line;
    return { text: lines.join('\n'), names: found.names, end: lines.slice(0, i + 1).join('\n').length };
  }
  return { text, names: [], end: 0 };
}

// Later whole-phrase occurrences of the same name (a signature, a reference line). ASCII-folded search, so
// "SAHIL REDDY" matches "Sahil Reddy"; only the full phrase, so a company called "Reddy Foods" is left alone.
/**
 * @param {string | any[]} text
 * @param {string} name
 * @param {any} from
 */
function maskNameOccurrences(text, name, from) {
  const needle = foldAscii(name);
  const hay = foldAscii(text);
  let out = text.slice(0, from);
  let i = from;
  for (;;) {
    const j = hay.indexOf(needle, i);
    if (j < 0) break;
    const before = j > 0 ? text[j - 1] : '';
    const after = j + needle.length < text.length ? text[j + needle.length] : '';
    if ((before && isWordChar(before)) || (after && isWordChar(after))) {
      out += text.slice(i, j + needle.length);
    } else {
      out += text.slice(i, j) + NAME;
    }
    i = j + needle.length;
  }
  return out + text.slice(i);
}

module.exports = { maskHeaderName, maskNameOccurrences };

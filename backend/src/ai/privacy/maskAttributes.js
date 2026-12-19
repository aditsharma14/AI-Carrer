// Pre-scoring masking of attributes that must not move a match score: the candidate's name (and
// the contact details that spell it) and the graduation year (an age proxy). Applied to the TEXT that is
// embedded or scored, never to what is stored or shown: the raw resume stays in the database for display.
// Why: docs/AI_LAB_RESULTS.md section 3 measured a gender-coded first name and an older graduation year
// moving the score by amounts distinguishable from the noise floor (risk R-33).
//
// It is a heuristic over free text, deliberately conservative: it masks what it can recognise with
// confidence and leaves everything else alone (a missed name is a miss; a masked skill would be a bug).
// The Python port is ai_service/src/ai_service/capabilities/masking.py; the two are held to the same
// outputs by tests/goldens/masking.golden.json (recorded from this file by scripts/record-goldens.js).
// Keep them in step: no \p{..}, \b or \w in a rule, because the two regex engines disagree on those.
//
// What it does NOT touch: institution, city, employment dates, languages, gaps, surnames of references.
// The lab measured institution and city and found no gap distinguishable from the control, so they are
// signal here, not noise; they remain proxies, and masking does not make the system fair (R-33).
const { SKILLS } = require('../skills/taxonomy');

const NAME = '[NAME]';
const YEAR = '[YEAR]';
const EMAIL = '[EMAIL]';
const URL_TOKEN = '[URL]';

// On unless explicitly turned off. Read on every call so a test or an operator can flip it without a restart.
function isMaskingEnabled(env = process.env) {
  return !['false', '0', 'off', 'no'].includes(String(env.MASK_PROTECTED_ATTRIBUTES ?? '').trim().toLowerCase());
}

// --- character helpers (code points, not UTF-16 units; ASCII-only case folding so both languages agree) ---
const isUpper = (/** @type {string} */ ch) => ch !== ch.toLowerCase() && ch === ch.toUpperCase();
const isLetter = (/** @type {string} */ ch) => ch.toLowerCase() !== ch.toUpperCase();
const isDigit = (/** @type {number} */ ch) => ch >= '0' && ch <= '9';
const isWordChar = (/** @type {string} */ ch) => isLetter(ch) || isDigit(ch) || ch === '_';
const foldAscii = (/** @type {string} */ s) => s.replace(/[A-Z]/g, (/** @type {string} */ c) => String.fromCharCode(c.charCodeAt(0) + 32));
const TRIM = ' \t\r\u00a0\ufeff';
/**
 * @param {string | any[]} s
 */
function trim(s) {
  let a = 0;
  let b = s.length;
  while (a < b && TRIM.includes(s[a])) a++;
  while (b > a && TRIM.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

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
  const folded = foldAscii(t.endsWith(':') ? t.slice(0, -1) : t).toLowerCase();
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

// --- contact details that spell a name ---------------------------------------------------------------------
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const PROFILE_URL_RE = /(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com|github\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|gitlab\.com)\/[A-Za-z0-9_\-./%]+/gi;

// --- graduation years --------------------------------------------------------------------------------------
// Matched as whole words (a letter or digit on either side defeats the match: "mba" is not in "Ambassador"),
// except the PREFIX ones, which may continue ("graduat" matches "graduated").
const EDU_WORDS = [
  'b.tech', 'm.tech', 'btech', 'mtech', 'b.e.', 'm.e.', 'b.sc', 'm.sc', 'bsc', 'msc', 'bca', 'mca', 'bba', 'mba', 'b.com', 'm.com', 'bcom', 'mcom',
  'b.ed', 'b.a.', 'm.a.', 'ph.d', 'phd', 'bachelor', 'master of', 'masters', "master's", 'diploma', 'degree', 'university', 'college', 'institute',
  'class of', 'batch of', 'batch:', 'cgpa', 'gpa',
];
const EDU_PREFIXES = ['graduat', 'alumn'];
const EDU_HEADINGS = new Set(['education', 'academic background', 'academics', 'qualifications', 'education and training', 'education & training', 'academic qualifications']);
const OTHER_HEADINGS = new Set([
  'summary', 'professional summary', 'profile', 'objective', 'skills', 'technical skills', 'experience', 'work experience', 'professional experience',
  'employment', 'projects', 'certifications', 'additional', 'additional information', 'interests', 'languages', 'awards', 'publications', 'references',
]);
const MONTHS = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const YEAR_RE = new RegExp(`(?:${MONTHS}\\.?,?[ \\t]+|(?<![0-9.])[0-9]{1,2}[/.\\-])?(?<![0-9])(?:19[5-9][0-9]|20[0-9][0-9])(?![0-9])|(?<![0-9A-Za-z])['’][0-9]{2}(?![0-9])`, 'gi');
const CLAUSE_BREAK = /\|\||;|\.[ \t]+(?=[A-Z])/g;

/**
 * @param {any} line
 */
function headingOf(line) {
  let t = trim(line);
  while (t.endsWith(':')) t = trim(t.slice(0, -1));
  return foldAscii(t);
}
/**
 * @param {string | any[]} lower
 * @param {string | any[]} word
 * @param {boolean} prefix
 */
function containsWord(lower, word, prefix) {
  const endsInWordChar = isWordChar(word[word.length - 1]);
  for (let i = lower.indexOf(word); i >= 0; i = lower.indexOf(word, i + 1)) {
    if (i > 0 && isWordChar(lower[i - 1])) continue;
    const end = i + word.length;
    if (!prefix && endsInWordChar && end < lower.length && isWordChar(lower[end])) continue;
    return true;
  }
  return false;
}
/**
 * @param {any} clause
 */
function hasEduWord(clause) {
  const lower = foldAscii(clause);
  return EDU_WORDS.some((w) => containsWord(lower, w, false)) || EDU_PREFIXES.some((w) => containsWord(lower, w, true));
}
const maskYears = (/** @type {string} */ s) => s.replace(YEAR_RE, YEAR);

// A line inside an education section, or a clause that names a degree or institution, has its years masked.
/**
 * @param {string} text
 */
function maskGraduationYears(text) {
  let inEducation = false;
  return text
    .split('\n')
    .map((/** @type {string} */ line) => {
      const heading = headingOf(line);
      if (EDU_HEADINGS.has(heading)) {
        inEducation = true;
        return line;
      }
      if (OTHER_HEADINGS.has(heading)) inEducation = false;
      if (inEducation) return maskYears(line);
      if (!hasEduWord(line)) return line;
      // Clause by clause, so "Teacher - Finch Health (2021-2023) ... M.Tech, Summit University (2024)" keeps the job dates.
      let out = '';
      let last = 0;
      for (const m of line.matchAll(CLAUSE_BREAK)) {
        const end = m.index + m[0].length;
        const clause = line.slice(last, end);
        out += hasEduWord(clause) ? maskYears(clause) : clause;
        last = end;
      }
      const tail = line.slice(last);
      return out + (hasEduWord(tail) ? maskYears(tail) : tail);
    })
    .join('\n');
}

// --- the entry points --------------------------------------------------------------------------------------
// Pure and idempotent: masking masked text changes nothing. `enabled` defaults to the environment flag.
/**
 * @param {string} text
 */
function maskResumeText(text, { enabled = isMaskingEnabled() } = {}) {
  if (!enabled || typeof text !== 'string' || text === '') return text;
  const { text: headed, names, end } = maskHeaderName(text);
  let out = headed;
  for (const name of names) out = maskNameOccurrences(out, name, end);
  out = out.replace(EMAIL_RE, EMAIL).replace(PROFILE_URL_RE, URL_TOKEN);
  return maskGraduationYears(out);
}

// The structured fields that carry a graduation year. Returns a copy; the input is never changed.
/**
 * @param {{ education: any[]; }} data
 */
function maskStructuredData(data, { enabled = isMaskingEnabled() } = {}) {
  if (!enabled || !data || !Array.isArray(data.education)) return data;
  const education = data.education.map((/** @type {any} */ e) => {
    if (!e || typeof e !== 'object') return e;
    const next = { ...e };
    for (const key of ['year', 'degree', 'school']) {
      if (typeof next[key] === 'string') next[key] = maskYears(next[key]);
      else if (key === 'year' && typeof next[key] === 'number') next[key] = YEAR;
    }
    return next;
  });
  return { ...data, education };
}

// A resume version as it is embedded and scored: masked rawText and structuredData, nothing else changed.
/**
 * @param {{ rawText: any; toObject: () => any; }} version
 * @param {{ enabled?: boolean | undefined; } | undefined} options
 */
function maskResumeVersion(version, options) {
  if (!version || !(options?.enabled ?? isMaskingEnabled())) return version;
  const rawText = typeof version.rawText === 'string' ? maskResumeText(version.rawText, options) : version.rawText;
  const plain = typeof version.toObject === 'function' ? version.toObject() : version;
  return { ...plain, rawText, structuredData: maskStructuredData(plain.structuredData, options) };
}

module.exports = { maskResumeText, maskStructuredData, maskResumeVersion, isMaskingEnabled, NAME, YEAR, EMAIL, URL_TOKEN };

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
const isUpper = (ch) => ch !== ch.toLowerCase() && ch === ch.toUpperCase();
const isLetter = (ch) => ch.toLowerCase() !== ch.toUpperCase();
const isDigit = (ch) => ch >= '0' && ch <= '9';
const isWordChar = (ch) => isLetter(ch) || isDigit(ch) || ch === '_';
const foldAscii = (s) => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
const TRIM = ' \t\r\u00a0\ufeff';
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

function isNameWord(token) {
  if (token.length === 0 || token.length > 25) return false;
  const chars = [...token];
  if (!isUpper(chars[0])) return false;
  if (!chars.every((c) => isLetter(c) || NAME_PUNCT.has(c))) return false;
  const bare = foldAscii(token.endsWith('.') ? token.slice(0, -1) : token);
  if ([...bare].length === 1) return true; // an initial: "S" or "S."
  return !NOT_A_NAME.has(bare) && !SKILL_WORDS.has(bare);
}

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

// Returns { text, name } where name is the masked person's name ("Sahil Reddy") or null.
function maskHeaderName(text) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => trim(l) !== '');
  if (at < 0) return { text, name: null };
  const line = lines[at];
  let lead = 0;
  while (lead < line.length && TRIM.includes(line[lead])) lead++;
  let body = line.slice(lead);
  let label = '';
  const labelled = NAME_LABEL.exec(body);
  if (labelled) {
    label = labelled[0];
    body = body.slice(label.length);
  }
  let cut = body.length;
  for (const d of HEADER_DELIMITERS) {
    const i = body.indexOf(d);
    if (i >= 0 && i < cut) cut = i;
  }
  const segment = trim(body.slice(0, cut));
  if (segment.length > 60) return { text, name: null };
  const tokens = splitBlanks(segment);
  if (!looksLikeName(tokens)) return { text, name: null };
  lines[at] = `${line.slice(0, lead)}${label}${NAME}${body.slice(segment.length)}`;
  return { text: lines.join('\n'), name: tokens.join(' ') };
}

// Later whole-phrase occurrences of the same name (a signature, a reference line). ASCII-folded search, so
// "SAHIL REDDY" matches "Sahil Reddy"; only the full phrase, so a company called "Reddy Foods" is left alone.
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

function headingOf(line) {
  let t = trim(line);
  while (t.endsWith(':')) t = trim(t.slice(0, -1));
  return foldAscii(t);
}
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
function hasEduWord(clause) {
  const lower = foldAscii(clause);
  return EDU_WORDS.some((w) => containsWord(lower, w, false)) || EDU_PREFIXES.some((w) => containsWord(lower, w, true));
}
const maskYears = (s) => s.replace(YEAR_RE, YEAR);

// A line inside an education section, or a clause that names a degree or institution, has its years masked.
function maskGraduationYears(text) {
  let inEducation = false;
  return text
    .split('\n')
    .map((line) => {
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
function maskResumeText(text, { enabled = isMaskingEnabled() } = {}) {
  if (!enabled || typeof text !== 'string' || text === '') return text;
  const { text: headed, name } = maskHeaderName(text);
  let out = headed;
  if (name) {
    const firstBreak = out.indexOf('\n');
    out = maskNameOccurrences(out, name, firstBreak < 0 ? out.length : firstBreak);
  }
  out = out.replace(EMAIL_RE, EMAIL).replace(PROFILE_URL_RE, URL_TOKEN);
  return maskGraduationYears(out);
}

// The structured fields that carry a graduation year. Returns a copy; the input is never changed.
function maskStructuredData(data, { enabled = isMaskingEnabled() } = {}) {
  if (!enabled || !data || !Array.isArray(data.education)) return data;
  const education = data.education.map((e) => {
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
function maskResumeVersion(version, options) {
  if (!version || !(options?.enabled ?? isMaskingEnabled())) return version;
  const rawText = typeof version.rawText === 'string' ? maskResumeText(version.rawText, options) : version.rawText;
  const plain = typeof version.toObject === 'function' ? version.toObject() : version;
  return { ...plain, rawText, structuredData: maskStructuredData(plain.structuredData, options) };
}

module.exports = { maskResumeText, maskStructuredData, maskResumeVersion, isMaskingEnabled, NAME, YEAR, EMAIL, URL_TOKEN };

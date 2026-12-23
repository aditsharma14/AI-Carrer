// Pre-scoring masking of attributes that must not move a match score: the candidate's name (and
// the contact details that spell it, the phone number and the street address) and the graduation year (an age proxy). Applied to the TEXT that is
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

// On unless explicitly turned off. Read on every call so a test or an operator can flip it without a restart.
const { EMAIL, EMAIL_RE, NAME, PROFILE_URL_RE, URL_TOKEN, YEAR, foldAscii } = require('./maskChars');
const { maskHeaderName, maskNameOccurrences } = require('./maskName');
const { maskContactDetails } = require('./maskContact');
const { maskPhones } = require('./maskPhone');
const { maskGraduationYears, maskYears } = require('./maskYears');

function isMaskingEnabled(env = process.env) {
  return !['false', '0', 'off', 'no'].includes(String(env.MASK_PROTECTED_ATTRIBUTES ?? '').trim().toLowerCase());
}

// --- the entry points --------------------------------------------------------------------------------------
// Pure and idempotent: masking masked text changes nothing. `enabled` defaults to the environment flag.
/**
 * @param {string} text
 * @param {{ enabled?: boolean, names?: string[] }} [options] `names`: names known from elsewhere (the account's name), masked wherever they appear
 */
function maskResumeText(text, { enabled = isMaskingEnabled(), names: known = [] } = {}) {
  if (!enabled || typeof text !== 'string' || text === '') return text;
  const { text: headed, names, end } = maskHeaderName(text);
  let out = headed;
  for (const name of names) out = maskNameOccurrences(out, name, end);
  out = maskKnownNames(out, known);
  out = out.replace(EMAIL_RE, EMAIL).replace(PROFILE_URL_RE, URL_TOKEN);
  return maskGraduationYears(maskContactDetails(out));
}

// For text that goes to a model provider and does not need the person's contact details (audit round 1, M5): the email, the profile
// links, the phone number and the street address become placeholders. The name and the years are NOT touched here: a parser needs the
// years, and a summary reads better with the name. Nothing stored or shown is changed. Pure and idempotent.
/**
 * @param {string} text
 */
function maskForProvider(text, { enabled = isMaskingEnabled() } = {}) {
  if (!enabled || typeof text !== 'string' || text === '') return text;
  return maskContactDetails(text.replace(EMAIL_RE, EMAIL).replace(PROFILE_URL_RE, URL_TOKEN));
}

// The same over every string in a value (a parsed resume, a tool result). Returns a copy.
/**
 * @param {any} value
 * @param {{ enabled?: boolean }} [options]
 * @returns {any}
 */
function maskValueForProvider(value, options) {
  return maskDeep(value, options, new Set());
}

// What a value is made of, for the walk below: plain data is walked; a Mongoose document is turned into plain data first (its own
// properties include circular links to its parent and internals); an ObjectId, a Date, a Buffer and any other class instance is
// returned as it is (it holds no free text); a value met again on the path from the root is a cycle and becomes a marker.
/**
 * @param {any} value
 * @param {any} options
 * @param {Set<any>} path
 * @returns {any}
 */
function maskDeep(value, options, path) {
  if (typeof value === 'string') return maskForProvider(value, options);
  if (!value || typeof value !== 'object') return value;
  if (typeof value.toObject === 'function' && typeof value.$__ !== 'undefined') return maskDeep(value.toObject({ depopulate: true, virtuals: false }), options, path);
  if (path.has(value)) return '[circular]';
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return value;
  path.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => maskDeep(item, options, path));
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v, options, path)]));
  } finally {
    path.delete(value);
  }
}

// The names to look for: the ones given (the account's name) and any not yet seen, each at least 3 characters, without duplicates.
/**
 * @param {any} list
 * @returns {string[]}
 */
function usableNames(list) {
  const seen = new Set();
  const out = [];
  for (const name of Array.isArray(list) ? list : []) {
    const n = typeof name === 'string' ? name.trim() : '';
    if (n.length < 3 || seen.has(foldAscii(n))) continue;
    seen.add(foldAscii(n));
    out.push(n);
  }
  return out;
}

// Whole-phrase, case-insensitive occurrences of each name ("Priya Natarajan", never "Priya" alone or a company that shares a surname).
/**
 * @param {string} text
 * @param {any} names
 */
function maskKnownNames(text, names) {
  let out = text;
  for (const name of usableNames(names)) out = maskNameOccurrences(out, name, 0);
  return out;
}

// Free text inside a structured resume (the summary, an experience description): the name, email, links, phone, address and graduation
// year are masked exactly as in a raw text. The first line of a MULTI-line summary may be the name itself, so it is looked for there.
/**
 * @param {any} text
 * @param {string[]} names
 */
function maskFreeText(text, names) {
  if (typeof text !== 'string' || text === '') return text;
  let body = text;
  const known = [...names];
  if (body.includes('\n')) {
    const head = maskHeaderName(body);
    body = head.text;
    known.push(...head.names);
  }
  body = maskKnownNames(body, known);
  return maskGraduationYears(maskContactDetails(body.replace(EMAIL_RE, EMAIL).replace(PROFILE_URL_RE, URL_TOKEN)));
}

// A field that names a thing (a skill, a job title, an employer, a school): only what can never be one of those is replaced, an email or
// a profile link. Names, phones and addresses are NOT looked for here: "Reddy Foods" and "10 Downing Street Ltd" are employers.
/**
 * @param {any} text
 */
function maskIdentifiers(text) {
  return typeof text === 'string' ? text.replace(EMAIL_RE, EMAIL).replace(PROFILE_URL_RE, URL_TOKEN) : text;
}

// Skills, titles, schools and degrees: an email, a profile link and a phone number as well (closing pass). Addresses and names are still not
// looked for (a school or a skill can read like either); the degree field also loses the account's own name. An employer keeps its digits.
/**
 * @param {any} text
 */
function maskNamedThing(text) {
  const out = maskIdentifiers(text);
  return typeof out === 'string' ? maskPhones(out) : out;
}

/**
 * @param {any} entry
 * @param {string[]} fields
 * @param {(value: any) => any} mask
 */
function maskFields(entry, fields, mask) {
  if (!entry || typeof entry !== 'object') return entry;
  const next = { ...entry };
  for (const key of fields) if (typeof next[key] === 'string') next[key] = mask(next[key]);
  return next;
}

// Every free-text field of the structured data, in one place (the one function the embedding, the scoring and the coach's retrieval all
// go through): summary and descriptions get the whole treatment, skills, titles, schools and degrees emails, links and phones (a degree the account's name too), employers only emails and links, education
// years the year rule. Returns a copy; the input is never changed.
/**
 * @param {any} data
 * @param {{ enabled?: boolean, names?: string[] }} [options]
 */
function maskStructuredData(data, { enabled = isMaskingEnabled(), names = [] } = {}) {
  if (!enabled || !data || typeof data !== 'object') return data;
  const next = { ...data };
  if (typeof next.summary === 'string') next.summary = maskFreeText(next.summary, names);
  if (Array.isArray(next.skills)) next.skills = next.skills.map((/** @type {any} */ s) => maskNamedThing(s));
  if (Array.isArray(next.experience)) {
    next.experience = next.experience.map((/** @type {any} */ e) => {
      const masked = maskFields(maskFields(e, ['company', 'startDate', 'endDate'], maskIdentifiers), ['title'], maskNamedThing);
      return maskFields(masked, ['description'], (value) => maskFreeText(value, names));
    });
  }
  if (Array.isArray(next.education)) {
    next.education = next.education.map((/** @type {any} */ e) => {
      if (!e || typeof e !== 'object') return e;
      const masked = maskFields(maskFields(e, ['school', 'year'], (value) => maskYears(maskNamedThing(value))), ['degree'], (value) => maskYears(maskNamedThing(maskKnownNames(value, names))));
      if (typeof masked.year === 'number') masked.year = YEAR;
      return masked;
    });
  }
  return next;
}

// A resume version as it is embedded and scored: masked rawText and structuredData, nothing else changed.
/**
 * @param {{ rawText: any; toObject: () => any; }} version
 * @param {{ enabled?: boolean | undefined; names?: string[] }} [options] `names`: the account's name, masked in the structured text too
 */
function maskResumeVersion(version, options) {
  if (!version || !(options?.enabled ?? isMaskingEnabled())) return version;
  const rawText = typeof version.rawText === 'string' ? maskResumeText(version.rawText, options) : version.rawText;
  const plain = typeof version.toObject === 'function' ? version.toObject() : version;
  // The name found at the top of the raw text is the person's name in the structured text too.
  const names = [...(options?.names ?? []), ...(typeof plain.rawText === 'string' ? maskHeaderName(plain.rawText).names : [])];
  return { ...plain, rawText, structuredData: maskStructuredData(plain.structuredData, { enabled: true, names }) };
}

// The skills list on its own, for the paths that send skills as a list (scoring, matching): the same masking maskStructuredData gives it.
/** @param {any} skills */
function maskSkills(skills) {
  return Array.isArray(skills) ? maskStructuredData({ skills }).skills : [];
}

module.exports = { maskSkills, maskForProvider, maskValueForProvider, maskResumeText, maskStructuredData, maskResumeVersion, isMaskingEnabled, NAME, YEAR, EMAIL, URL_TOKEN };

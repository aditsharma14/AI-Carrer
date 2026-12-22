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
const { EMAIL, EMAIL_RE, NAME, PROFILE_URL_RE, URL_TOKEN, YEAR } = require('./maskChars');
const { maskHeaderName, maskNameOccurrences } = require('./maskName');
const { maskContactDetails } = require('./maskContact');
const { maskGraduationYears, maskYears } = require('./maskYears');

function isMaskingEnabled(env = process.env) {
  return !['false', '0', 'off', 'no'].includes(String(env.MASK_PROTECTED_ATTRIBUTES ?? '').trim().toLowerCase());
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
  if (typeof value === 'string') return maskForProvider(value, options);
  if (Array.isArray(value)) return value.map((item) => maskValueForProvider(item, options));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskValueForProvider(v, options)]));
  return value;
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
 * @param {{ enabled?: boolean | undefined; }} [options]
 */
function maskResumeVersion(version, options) {
  if (!version || !(options?.enabled ?? isMaskingEnabled())) return version;
  const rawText = typeof version.rawText === 'string' ? maskResumeText(version.rawText, options) : version.rawText;
  const plain = typeof version.toObject === 'function' ? version.toObject() : version;
  return { ...plain, rawText, structuredData: maskStructuredData(plain.structuredData, options) };
}

module.exports = { maskForProvider, maskValueForProvider, maskResumeText, maskStructuredData, maskResumeVersion, isMaskingEnabled, NAME, YEAR, EMAIL, URL_TOKEN };

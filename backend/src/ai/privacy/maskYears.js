const { YEAR, foldAscii, isWordChar, trim } = require('./maskChars');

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
  while (/** @type {any} */ (t).endsWith(':')) t = trim(t.slice(0, -1));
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

module.exports = { maskGraduationYears, maskYears };

// The keyword list behind the plain-string skill matching used in two places: the stub-mode
// resume structuring (ai/services/resumeParser.service.js) and pulling skills out of a job
// description (modules/jobs/job.service.js). It is not an AI decision, so it lives here, in
// neither the AI layer nor a feature module. One list, so the two cannot drift apart.
const KNOWN_SKILLS = [
  'javascript', 'typescript', 'react', 'node.js', 'node', 'express', 'mongodb', 'sql', 'python',
  'java', 'aws', 'docker', 'kubernetes', 'graphql', 'css', 'html', 'redux', 'next.js', 'vue',
  'angular', 'c++', 'c#', 'go', 'rust', 'figma', 'project management', 'leadership',
];

// The known skills that appear in `text` (case-insensitive substring match).
/** @param {string} text */
function skillsIn(text) {
  const lower = String(text).toLowerCase();
  return KNOWN_SKILLS.filter((skill) => lower.includes(skill));
}

module.exports = { KNOWN_SKILLS, skillsIn };

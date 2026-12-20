const aiClient = require('../client/aiClient');
const buildSkillGapPrompt = require('../prompts/skillGapAnalyzer.v2');

// No real role-taxonomy service exists yet — this is the seam where one
// would plug in. A small lookup table with a generic fallback is an honest,
// labeled placeholder rather than pretending to cover every role.
const ROLE_SKILL_MAP = {
  'frontend engineer': ['javascript', 'react', 'css', 'html', 'typescript', 'testing'],
  'backend engineer': ['node.js', 'sql', 'api design', 'docker', 'system design'],
  'full stack engineer': ['javascript', 'react', 'node.js', 'sql', 'api design'],
  'data scientist': ['python', 'sql', 'statistics', 'machine learning', 'pandas'],
  'product manager': ['roadmapping', 'stakeholder management', 'analytics', 'communication'],
};
const GENERIC_FALLBACK = ['communication', 'leadership', 'project management', 'problem solving'];

/**
 * @param {string} targetRole
 */
function getRequiredSkillsForRole(targetRole) {
  const key = Object.keys(ROLE_SKILL_MAP).find((role) => targetRole.toLowerCase().includes(role));
  return key ? /** @type {any} */ (ROLE_SKILL_MAP)[key] : GENERIC_FALLBACK;
}

// Fuzzy match via normalization (lowercase, strip punctuation) rather than
// exact string equality — "Node" / "Node.js" / "NodeJS" should all count as
// the same skill. This is the embedding-similarity fallback from
// docs/ARCHITECTURE.md §5.2's failure-handling note, used here as the
// primary mechanism since there's no real embedding model configured yet.
/**
 * @param {string} skill
 */
function normalize(skill) {
  return skill.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * @param {any[]} resumeSkills
 * @param {any[]} requiredSkills
 */
function computeGapsAndStrengths(resumeSkills, requiredSkills) {
  const normalizedResumeSkills = new Set(resumeSkills.map(normalize));
  const missing = requiredSkills.filter((/** @type {any} */ skill) => !normalizedResumeSkills.has(normalize(skill)));

  // Heuristic priority, not a real ML ranking: earlier entries in the
  // role's required-skills list are treated as more core to the role.
  const gaps = missing.map((/** @type {any} */ skill, /** @type {number} */ index) => ({
    skill,
    priority: index < 2 ? 'high' : index < 4 ? 'medium' : 'low',
  }));

  return { gaps, strengths: resumeSkills };
}

/**
 * @param {{ resumeSkills: any, targetRole: any }} param0
 */
async function analyzeSkillGap({ resumeSkills, targetRole }) {
  const requiredSkills = getRequiredSkillsForRole(targetRole);
  const { gaps, strengths } = computeGapsAndStrengths(resumeSkills, requiredSkills);

  let explanation;
  try {
    explanation = await aiClient.complete({
      promptVersion: 'skillGapAnalyzer.v2',
      messages: buildSkillGapPrompt({ targetRole, gaps, strengths }),
    });
  } catch {
    explanation = null;
  }

  return { targetRole, gaps, strengths, explanation };
}

module.exports = { analyzeSkillGap, getRequiredSkillsForRole };

const { dataBlock, skillList, DATA_RULE } = require('./dataBlock');

// v2: strengths are the user's own resume skills, so they are wrapped as data.
/**
 * @param {{ targetRole: any, gaps: any, strengths: any }} param0
 */
module.exports = function buildSkillGapPrompt({ targetRole, gaps, strengths }) {
  return [
    {
      role: 'system',
      content:
        'You explain a skill gap analysis that has already been computed. Do not change the gaps or strengths listed. ' +
        DATA_RULE,
    },
    {
      role: 'user',
      content:
        dataBlock(
          'candidate_data',
          `Target role: ${targetRole}\nGaps: ${skillList(gaps.map((/** @type {{ skill: any; }} */ g) => g.skill)) || 'none'}\n` +
            `Strengths: ${skillList(strengths) || 'none'}`
        ) + '\n\nWrite 2-3 encouraging, specific sentences.',
    },
  ];
};

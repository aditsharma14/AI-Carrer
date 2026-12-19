// Every agent by name, so a stored AgentRun can be matched to its definition (to resume it after an
// approval, or to replay it).
const careerCoach = require('./careerCoachAgent').agent;
const hiring = require('./hiringAgent').agent;
const interview = require('./interviewAgent').agent;
const { agent: learning, planAgent: learningPlan } = require('./learningAgent');

const AGENTS = { [careerCoach.name]: careerCoach, [hiring.name]: hiring, [interview.name]: interview, [learning.name]: learning, [learningPlan.name]: learningPlan };

module.exports = { AGENTS, getAgent: (/** @type {string | number} */ name) => AGENTS[name] || null };

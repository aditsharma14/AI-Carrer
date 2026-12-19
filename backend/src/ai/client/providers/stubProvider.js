const { skillsIn } = require('../../../lib/knownSkills');

const KNOWN_RESOURCES = {
  'node.js': { title: 'Node.js Documentation', provider: 'nodejs.org', url: 'https://nodejs.org/en/docs' },
  sql: { title: 'SQL for Data Analysis', provider: 'Mode Analytics', url: 'https://mode.com/sql-tutorial' },
  docker: { title: 'Docker Get Started Guide', provider: 'docker.com', url: 'https://docs.docker.com/get-started' },
  react: { title: 'React Documentation', provider: 'react.dev', url: 'https://react.dev/learn' },
  'api design': { title: 'Designing Web APIs', provider: "O'Reilly", url: null },
  'system design': { title: 'System Design Primer', provider: 'GitHub', url: 'https://github.com/donnemartin/system-design-primer' },
};
const GENERIC_RESOURCE = { title: 'Recommended courses', provider: 'Coursera', url: 'https://www.coursera.org' };

const QUESTION_TEMPLATES = {
  technical: [
    { question: "Walk me through how you would design a system to handle this role's core technical challenge.", rationale: 'Tests system design thinking under role-relevant constraints.' },
    { question: 'Describe a time you had to debug a hard production issue. What was your process?', rationale: 'Reveals debugging methodology and ownership.' },
    { question: 'How do you decide when to introduce an abstraction versus keeping code simple?', rationale: 'Tests engineering judgment, not just syntax knowledge.' },
    { question: 'What trade-offs would you consider when choosing a database for a new feature?', rationale: 'Tests breadth of technical decision-making.' },
    { question: 'How do you approach writing tests for code you did not write?', rationale: 'Reveals quality and maintenance mindset.' },
  ],
  behavioral: [
    { question: 'Tell me about a time you disagreed with a teammate. How did you resolve it?', rationale: 'Tests collaboration and conflict resolution.' },
    { question: 'Describe a project that did not go as planned. What did you learn?', rationale: 'Tests self-awareness and growth mindset.' },
    { question: 'How do you prioritize when you have more work than time?', rationale: 'Tests time management and judgment under pressure.' },
    { question: 'Tell me about a time you had to give difficult feedback.', rationale: 'Tests communication and leadership maturity.' },
    { question: 'What motivates you to do your best work?', rationale: 'Tests fit and intrinsic motivation.' },
  ],
  screening: [
    { question: 'Why are you interested in this role?', rationale: 'Confirms genuine interest versus a generic application.' },
    { question: 'Walk me through your background at a high level.', rationale: 'Establishes context for the rest of the conversation.' },
    { question: 'What are you looking for in your next role?', rationale: 'Checks alignment with what this role actually offers.' },
    { question: 'What is your availability and expected timeline?', rationale: 'Practical logistics check.' },
    { question: 'What questions do you have for us?', rationale: 'Gauges preparation and genuine curiosity.' },
  ],
};

/**
 * @param {any[]} messages
 * @param {string} tag
 */
function taggedContent(messages, tag) {
  const prompt = messages.map((/** @type {{ content: any; }} */ message) => message.content).join('\n');
  const open = `<${tag}>\n`;
  const close = `\n</${tag}>`;
  const start = prompt.indexOf(open);
  const end = prompt.indexOf(close, start + open.length);
  if (start < 0 || end < 0) throw new Error(`stubProvider: missing <${tag}> prompt data`);
  return prompt.slice(start + open.length, end);
}

/**
 * @param {any[]} messages
 * @param {string} tag
 */
function maybeTaggedContent(messages, tag) {
  const prompt = messages.map((/** @type {{ content: any; }} */ message) => message.content).join('\n');
  const open = `<${tag}>\n`;
  const close = `\n</${tag}>`;
  const start = prompt.indexOf(open);
  if (start < 0) return null;
  const end = prompt.indexOf(close, start + open.length);
  if (end < 0) throw new Error(`stubProvider: missing closing </${tag}> prompt data`);
  return prompt.slice(start + open.length, end);
}

/**
 * @param {any} messages
 */
function resumeStructure(messages) {
  const rawText = taggedContent(messages, 'resume');
  return {
    summary: rawText.slice(0, 280).trim(),
    skills: skillsIn(rawText),
    experience: [],
    education: [],
  };
}

/**
 * @param {any} messages
 */
function resumeReview(messages) {
  const structuredData = JSON.parse(taggedContent(messages, 'resume_data'));
  const suggestions = [];

  if (!structuredData.summary || structuredData.summary.length < 40) {
    suggestions.push({
      section: 'Summary',
      issue: 'Summary is missing or too short to convey your background.',
      suggestion: 'Add 2-3 sentences covering your role, years of experience, and your strongest skill area.',
      severity: 'medium',
    });
  }

  if (structuredData.skills.length < 3) {
    suggestions.push({
      section: 'Skills',
      issue: 'Fewer than 3 skills listed.',
      suggestion: 'List the specific tools and technologies you used in each role, not just general skills.',
      severity: 'high',
    });
  }

  for (const exp of structuredData.experience) {
    if (!exp.description || exp.description.length < 30) {
      suggestions.push({
        section: `Experience — ${exp.title || 'untitled role'}`,
        issue: 'Description is missing or too brief to show impact.',
        suggestion: 'Add a quantified result, e.g. "Reduced page load time by 40%" instead of a duty list.',
        severity: 'medium',
      });
    }
  }

  return { suggestions };
}

/**
 * @param {any[]} messages
 */
function atsExplanation(messages) {
  const prompt = messages.map((/** @type {{ content: any; }} */ message) => message.content).join('\n');
  const score = /(?:^|\n)Score: (\d+)\/100/.exec(prompt)?.[1];
  const missing = /(?:^|\n)Missing keywords: ([^\r\n]*)/.exec(prompt)?.[1];
  if (score === undefined || missing === undefined) throw new Error('stubProvider: missing ATS score prompt data');

  return `This resume scores ${score}/100. ` +
    (missing !== 'none' ? `Consider adding: ${missing}.` : 'Good keyword coverage for this role.');
}

/**
 * @param {any} messages
 */
function jobMatchExplanation(messages) {
  const data = taggedContent(messages, 'candidate_data');
  const score = /^Score: (\d+)%$/m.exec(data)?.[1];
  const skills = /^Matched skills: (.*)$/m.exec(data)?.[1];
  if (score === undefined || skills === undefined) throw new Error('stubProvider: missing job match prompt data');

  const matched = skills === 'none' ? [] : skills.split(', ');
  return `Matches ${score}% on this role, with strength in ${matched.slice(0, 2).join(' and ') || 'their listed skills'}.`;
}

/**
 * @param {any} messages
 */
function candidateRankExplanation(messages) {
  const data = taggedContent(messages, 'candidate_data');
  const scores = [...data.matchAll(/Candidate [AB] — score (\d+)%/g)].map((match) => Number(match[1]));
  if (scores.length !== 2) throw new Error('stubProvider: missing candidate ranking prompt data');

  const higher = scores[0] >= scores[1] ? 'A' : 'B';
  return `Candidate ${higher} ranked higher with a ${Math.max(...scores)}% match versus ${Math.min(...scores)}%.`;
}

/**
 * @param {any[]} messages
 */
function interviewQuestions(messages) {
  const prompt = messages.map((/** @type {{ content: any; }} */ message) => message.content).join('\n');
  const type = /You write (\w+) interview questions/.exec(prompt)?.[1];
  const targetRole = /^Target role: (.*)$/m.exec(prompt)?.[1];
  if (!type || !targetRole) throw new Error('stubProvider: missing interview question prompt data');

  const templates = QUESTION_TEMPLATES[type] || QUESTION_TEMPLATES.behavioral;
  return {
    questions: templates.map((/** @type {{ question: string; }} */ template) => ({
      ...template,
      question: template.question.replace(/this role/i, `the ${targetRole} role`),
    })),
  };
}

/**
 * @param {any} messages
 * @param {{ agent: any }} param1
 */
function interviewFeedback(messages, { agent } = {}) {
  const questionsAndAnswers = JSON.parse(taggedContent(messages, 'transcript'));
  /**
   * @param {{ question: any, answer: any }} param0
   */
  const scorePerQuestion = questionsAndAnswers.map(({ question, answer }) => {
    const wordCount = (answer || '').trim().split(/\s+/).filter(Boolean).length;
    return { question, score: Math.min(100, 40 + wordCount * 4) };
  });
  const average = scorePerQuestion.reduce((/** @type {any} */ sum, /** @type {{ score: any; }} */ item) => sum + item.score, 0) / (scorePerQuestion.length || 1);

  const feedback = {
    strengths: average >= 60
      ? ['Answers were detailed and specific.', 'Communicated clearly across multiple questions.']
      : ['Engaged with every question asked.'],
    improvements: average < 80
      ? ['Add more concrete examples to back up claims.', 'Expand on the impact or outcome of each story.']
      : ['Keep reinforcing specific metrics in your answers.'],
    scorePerQuestion,
  };
  return agent ? { reply: feedback, toolCall: null } : feedback;
}

/**
 * @param {any} messages
 */
function skillGapExplanation(messages) {
  const data = taggedContent(messages, 'candidate_data');
  const targetRole = /^Target role: (.*)$/m.exec(data)?.[1];
  const gaps = /^Gaps: (.*)$/m.exec(data)?.[1];
  const strengths = /^Strengths: (.*)$/m.exec(data)?.[1];
  if (targetRole === undefined || gaps === undefined || strengths === undefined) throw new Error('stubProvider: missing skill gap prompt data');

  if (gaps === 'none') return `Your current skills already cover what's typically expected for ${targetRole}. Nice work.`;
  const missing = gaps.split(', ');
  const strong = strengths === 'none' ? [] : strengths.split(', ');
  return `You're missing ${missing.length} key skill(s) for ${targetRole}, most importantly ${missing[0]}. ` +
    `Your existing strengths in ${strong.slice(0, 2).join(' and ') || 'your current skillset'} are a solid foundation to build from.`;
}

const SAVE_GOAL = /^\s*save (?:my |a )?goal\s*:\s*(\S.{0,199})$/i;

/**
 * @param {string | any[]} messages
 */
function careerCoachReply(messages) {
  const finalUserTurn = messages[messages.length - 1]?.content || '';
  const questionMarker = '\n\nQuestion: ';
  const questionStart = finalUserTurn.lastIndexOf(questionMarker);
  if (questionStart < 0) throw new Error('stubProvider: missing career coach question prompt data');
  const message = finalUserTurn.slice(questionStart + questionMarker.length);
  const rawToolResult = maybeTaggedContent(messages, 'tool_result');
  const toolResult = rawToolResult === null ? null : JSON.parse(rawToolResult);

  if (toolResult?.saved === true) return { reply: 'Done. I saved that goal.', toolCall: null };
  const wanted = toolResult === null ? SAVE_GOAL.exec(message) : null;
  if (wanted) return { reply: null, toolCall: { name: 'saveGoal', args: { title: wanted[1].trim() } } };

  const rawContext = maybeTaggedContent(messages, 'context');
  const topChunk = rawContext === null ? null : rawContext.split('\n---\n')[0].replace(/^\[c:[^\]]+\]\s*/, '');
  const grounding = topChunk === null ? '' : ` Looking at your background, I can see: "${topChunk.slice(0, 120)}" — let's build on that.`;
  return {
    reply: `Thanks for sharing that.${grounding} A concrete next step related to "${message}" would be worth trying this week.`,
    toolCall: null,
  };
}

/**
 * @param {any} messages
 */
function candidateSummaryReply(messages) {
  const data = taggedContent(messages, 'candidate_data');
  const name = /^Name: (.*)$/m.exec(data)?.[1];
  const score = /^Match score: (\d+)%$/m.exec(data)?.[1];
  const matchedSkills = /^Matched skills: (.*)$/m.exec(data)?.[1];
  const gapSkills = /^Gaps: (.*)$/m.exec(data)?.[1];
  if ([name, score, matchedSkills, gapSkills].some((value) => value === undefined)) {
    throw new Error('stubProvider: missing candidate summary prompt data');
  }

  const strengths = matchedSkills === 'none' ? 'their core skills' : matchedSkills.split(', ').slice(0, 2).join(' and ');
  const gapsText = gapSkills === 'none' ? '' : ` They don't yet show experience with ${gapSkills.split(', ').slice(0, 2).join(' and ')}.`;
  return {
    reply: `${name} matches ${score}% of this role's requirements, with strong alignment in ${strengths}.${gapsText}`,
    toolCall: null,
  };
}

/**
 * @param {any} messages
 * @param {{ agent: any, tools?: any }} param1
 */
function learningRecommendations(messages, { agent, tools = [] } = {}) {
  const rawGaps = taggedContent(messages, 'skill_gaps');
  const gaps = rawGaps === 'none'
    ? []
    : rawGaps.split(', ').map((/** @type {string} */ entry) => entry.replace(/\s+\([^)]*\)$/, ''));
  const items = gaps.map((/** @type {string} */ skill) => ({
    ...(KNOWN_RESOURCES[skill.toLowerCase()] || GENERIC_RESOURCE),
    skill,
  }));
  const hasToolResult = maybeTaggedContent(messages, 'tool_result') !== null;
  const canSave = tools.some((tool) => tool.name === 'saveLearningPlan');

  if (agent && canSave && !hasToolResult) {
    return { reply: null, toolCall: { name: 'saveLearningPlan', args: { items } } };
  }
  return agent ? { reply: { items }, toolCall: null } : { items };
}

const fixtures = {
  /**
   * @param {{ messages: any }} param0
   */
  'atsScorer.v1': ({ messages }) => atsExplanation(messages),
  /**
   * @param {{ messages: any }} param0
   */
  'candidateRanker.v2': ({ messages }) => candidateRankExplanation(messages),
  /**
   * @param {{ messages: any }} param0
   */
  'candidateSummary.v2': ({ messages }) => candidateSummaryReply(messages),
  /**
   * @param {{ messages: any }} param0
   */
  'careerCoach.v2': ({ messages }) => careerCoachReply(messages),
  /**
   * @param {{ messages: any }} param0
   */
  'interviewGenerator.v1': ({ messages }) => interviewQuestions(messages),
  /**
   * @param {{ messages: any }} param0
   */
  'jobMatcher.v2': ({ messages }) => jobMatchExplanation(messages),
  /**
   * @param {{ messages: any, options: any }} param0
   */
  'learningRecommender.v2': ({ messages, ...options }) => learningRecommendations(messages, options),
  /**
   * @param {{ messages: any, options: any }} param0
   */
  'mockInterviewAgent.v2': ({ messages, ...options }) => interviewFeedback(messages, options),
  /**
   * @param {{ messages: any }} param0
   */
  'resumeParser.v2': ({ messages }) => resumeStructure(messages),
  /**
   * @param {{ messages: any }} param0
   */
  'resumeReviewer.v1': ({ messages }) => resumeReview(messages),
  /**
   * @param {{ messages: any }} param0
   */
  'skillGapAnalyzer.v2': ({ messages }) => skillGapExplanation(messages),
};

/**
 * @param {{ promptVersion: any, messages?: any, mock?: any, options: any }} param0
 */
async function complete({ promptVersion, messages = [], mock, ...options }) {
  const start = Date.now();
  const fixture = fixtures[promptVersion];
  if (typeof mock !== 'function' && !fixture) {
    throw new Error(`stubProvider.complete() has no fixture for ${promptVersion}`);
  }
  const content = typeof mock === 'function' ? await mock() : await fixture({ messages, ...options });
  const latencyMs = Date.now() - start;

  return {
    content,
    tokensIn: 0,
    tokensOut: 0,
    latencyMs,
  };
}

// NOT semantically meaningful — this produces a structurally valid vector
// (same dimension every time, deterministic for the same input) so cosine
// similarity code in the matching/RAG layers runs end-to-end, but it does
// NOT represent real semantic closeness between texts. Swapping AI_PROVIDER
// to a real provider is required before trusting any matching score.
const EMBEDDING_DIM = 64;

/**
 * @param {string} text
 */
async function embed(text) {
  const vector = new Array(EMBEDDING_DIM).fill(0);
  for (let i = 0; i < text.length; i++) {
    vector[i % EMBEDDING_DIM] += text.charCodeAt(i);
  }
  const magnitude = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / magnitude);
}

/**
 * @param {any[]} texts
 */
async function embedMany(texts) {
  return Promise.all(texts.map((/** @type {any} */ text) => embed(text)));
}

module.exports = { complete, embed, embedMany };

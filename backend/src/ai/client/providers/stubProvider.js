const { skillsIn } = require('../../../lib/knownSkills');

function taggedContent(messages, tag) {
  const prompt = messages.map((message) => message.content).join('\n');
  const open = `<${tag}>\n`;
  const close = `\n</${tag}>`;
  const start = prompt.indexOf(open);
  const end = prompt.indexOf(close, start + open.length);
  if (start < 0 || end < 0) throw new Error(`stubProvider: missing <${tag}> prompt data`);
  return prompt.slice(start + open.length, end);
}

function resumeStructure(messages) {
  const rawText = taggedContent(messages, 'resume');
  return {
    summary: rawText.slice(0, 280).trim(),
    skills: skillsIn(rawText),
    experience: [],
    education: [],
  };
}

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

function atsExplanation(messages) {
  const prompt = messages.map((message) => message.content).join('\n');
  const score = /(?:^|\n)Score: (\d+)\/100/.exec(prompt)?.[1];
  const missing = /(?:^|\n)Missing keywords: ([^\r\n]*)/.exec(prompt)?.[1];
  if (score === undefined || missing === undefined) throw new Error('stubProvider: missing ATS score prompt data');

  return `This resume scores ${score}/100. ` +
    (missing !== 'none' ? `Consider adding: ${missing}.` : 'Good keyword coverage for this role.');
}

function jobMatchExplanation(messages) {
  const data = taggedContent(messages, 'candidate_data');
  const score = /^Score: (\d+)%$/m.exec(data)?.[1];
  const skills = /^Matched skills: (.*)$/m.exec(data)?.[1];
  if (score === undefined || skills === undefined) throw new Error('stubProvider: missing job match prompt data');

  const matched = skills === 'none' ? [] : skills.split(', ');
  return `Matches ${score}% on this role, with strength in ${matched.slice(0, 2).join(' and ') || 'their listed skills'}.`;
}

function candidateRankExplanation(messages) {
  const data = taggedContent(messages, 'candidate_data');
  const scores = [...data.matchAll(/Candidate [AB] — score (\d+)%/g)].map((match) => Number(match[1]));
  if (scores.length !== 2) throw new Error('stubProvider: missing candidate ranking prompt data');

  const higher = scores[0] >= scores[1] ? 'A' : 'B';
  return `Candidate ${higher} ranked higher with a ${Math.max(...scores)}% match versus ${Math.min(...scores)}%.`;
}

const fixtures = {
  'atsScorer.v1': ({ messages }) => atsExplanation(messages),
  'candidateRanker.v2': ({ messages }) => candidateRankExplanation(messages),
  'jobMatcher.v2': ({ messages }) => jobMatchExplanation(messages),
  'resumeParser.v2': ({ messages }) => resumeStructure(messages),
  'resumeReviewer.v1': ({ messages }) => resumeReview(messages),
};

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

async function embed(text) {
  const vector = new Array(EMBEDDING_DIM).fill(0);
  for (let i = 0; i < text.length; i++) {
    vector[i % EMBEDDING_DIM] += text.charCodeAt(i);
  }
  const magnitude = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / magnitude);
}

async function embedMany(texts) {
  return Promise.all(texts.map((text) => embed(text)));
}

module.exports = { complete, embed, embedMany };

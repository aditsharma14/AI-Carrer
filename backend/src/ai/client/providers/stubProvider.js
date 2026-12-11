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

const fixtures = {
  'resumeParser.v2': ({ messages }) => resumeStructure(messages),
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

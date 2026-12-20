
const { atsExplanation, candidateRankExplanation, candidateSummaryReply, careerCoachReply, interviewFeedback, interviewQuestions, jobMatchExplanation, learningRecommendations, resumeReview, resumeStructure, skillGapExplanation } = require('./stubBuilders');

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
  'learningRecommender.v2': ({ messages, ...options }) => learningRecommendations(messages, /** @type {any} */ (options)),
  /**
   * @param {{ messages: any, options: any }} param0
   */
  'mockInterviewAgent.v2': ({ messages, ...options }) => interviewFeedback(messages, /** @type {any} */ (options)),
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
  const fixture = /** @type {any} */ (fixtures)[promptVersion];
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

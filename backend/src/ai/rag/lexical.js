// Lexical retrieval with no dependency: a tokenizer and Okapi BM25. It is half of hybrid
// retrieval (the other half is the vector score) and the whole of it when the embedding
// provider is down, so it must work on its own: it reads text, nothing else.
const STOPWORDS = new Set(
  ('a an and are as at be but by for from has have in into is it its of on or our that the their this to was were will with you your we they he she not no can able ' +
    'job role work working experience years year team strong good using use used').split(/\s+/)
);

// Keeps skill-shaped tokens whole: node.js, c++, c#, ci/cd, k8s.
const TOKEN = /[a-z0-9][a-z0-9+#]*(?:[./][a-z0-9+#]+)*[+#]*/g;

// D5: String.match with a global regex returns the matched strings directly; matchAll built a match array (index, input, groups)
// per token that this function never read. Same tokens in the same order (test/tokenizeEquivalence.test.js), about 1.7x faster
// (docs/PERF_CASE_STUDY.md).
/**
 * @param {any} text
 */
function tokenize(text) {
  const matches = String(text || '').toLowerCase().match(TOKEN);
  if (!matches) return [];
  const out = [];
  for (let i = 0; i < matches.length; i++) {
    const token = matches[i];
    if (token.length < 2 && !(token >= 'a' && token <= 'z')) continue;
    if (STOPWORDS.has(token)) continue;
    out.push(token);
  }
  return out;
}

// Where the query's terms occur in `text`, as [start, end) character offsets into that exact
// string: the "text spans" an explanation cites.
/**
 * @param {any} text
 * @param {Iterable<any> | null | undefined} queryTerms
 */
function termSpans(text, queryTerms, max = 5) {
  const terms = new Set(queryTerms);
  const spans = [];
  const lower = String(text || '').toLowerCase();
  for (const match of lower.matchAll(TOKEN)) {
    if (terms.has(match[0])) {
      spans.push({ start: match.index, end: match.index + match[0].length });
      if (spans.length >= max) break;
    }
  }
  return spans;
}

const K1 = 1.2;
const B = 0.75;

// BM25 over `docs` ([{ id, text }]) for `query`. IDF comes from these docs, so the ranking
// reflects the pool being searched. Returns [{ id, score }] for docs with a positive score,
// best first; ties broken by id so the order is reproducible.
/**
 * @param {any} query
 * @param {any[]} docs
 */
function bm25Rank(query, docs) {
  const queryTerms = [...new Set(tokenize(query))];
  if (queryTerms.length === 0 || docs.length === 0) return [];

  const tokenized = docs.map((/** @type {{ id: any; text: any; }} */ doc) => ({ id: doc.id, tokens: tokenize(doc.text) }));
  const avgLength = tokenized.reduce((/** @type {any} */ sum, /** @type {{ tokens: string | any[]; }} */ d) => sum + d.tokens.length, 0) / tokenized.length || 1;

  const docFreq = new Map();
  for (const { tokens } of tokenized) {
    for (const term of new Set(tokens)) docFreq.set(term, (docFreq.get(term) || 0) + 1);
  }
  const n = tokenized.length;

  const scored = [];
  for (const { id, tokens } of tokenized) {
    const counts = new Map();
    for (const token of tokens) counts.set(token, (counts.get(token) || 0) + 1);
    let score = 0;
    for (const term of queryTerms) {
      const tf = counts.get(term);
      if (!tf) continue;
      const df = docFreq.get(term);
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      score += (idf * (tf * (K1 + 1))) / (tf + K1 * (1 - B + (B * tokens.length) / avgLength));
    }
    if (score > 0) scored.push({ id, score });
  }
  return scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
}

// Share of the distinct query terms that appear in `text`, 0..1. The keyword-only score a
// job gets when it has no stored vectors yet.
/**
 * @param {Iterable<any> | null | undefined} queryTerms
 * @param {any} text
 */
function coverage(queryTerms, text) {
  const terms = [...new Set(queryTerms)];
  if (terms.length === 0) return 0;
  const present = new Set(tokenize(text));
  return terms.filter((t) => present.has(t)).length / terms.length;
}

module.exports = { tokenize, termSpans, bm25Rank, coverage };

// Reciprocal rank fusion: combines rankings that are not on the same scale (a BM25 score and
// a cosine similarity cannot be added) by using only the POSITION in each list.
//   score(d) = sum over lists of 1 / (k + rank(d))      (rank starts at 1)
// k = 60 is the value from the original paper; it keeps one list's top spot from swamping
// the rest. A document missing from a list simply gets nothing from that list.
const RRF_K = 60;

// rankings: array of arrays of ids, best first. Returns [{ id, score, ranks: [rank|null, ...] }].
/**
 * @param {any[]} rankings
 */
function reciprocalRankFusion(rankings, k = RRF_K) {
  const fused = new Map();
  rankings.forEach((/** @type {any[]} */ list, /** @type {string | number} */ listIndex) => {
    list.forEach((/** @type {any} */ id, /** @type {number} */ i) => {
      const entry = fused.get(id) || { id, score: 0, ranks: rankings.map(() => null) };
      entry.score += 1 / (k + i + 1);
      entry.ranks[listIndex] = i + 1;
      fused.set(id, entry);
    });
  });
  return [...fused.values()].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
}

module.exports = { reciprocalRankFusion, RRF_K };

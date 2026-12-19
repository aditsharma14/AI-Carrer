// Recruiter search by a candidate's NAME (R-33 follow-up).
//
// The name is masked out of every text that is embedded or scored (ai/privacy/maskAttributes.js), so a
// name query can no longer match resume text. It is matched here instead, against the candidate's DISPLAY
// name, the `name` on their user account: a field that is stored for display, is never part of a chunk,
// never embedded and never an input to a score. The match only decides who is LISTED under `nameMatches`;
// it does not touch `items`, their `score` or their `rank`, which are computed from masked text alone.
//
// Scope is the caller's: the candidates passed in are the ones the recruiter's tenant-scoped application
// list already yielded (see candidateSearch.service.js). No query can widen that set.
//
// A query is a name query when EVERY one of its words is the beginning of some word of the name
// ("sahil", "sah red", "reddy sahil"); "sahil node" is not, because "node" is not part of the name.
/**
 * @param {any} text
 */
function words(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * @param {any} query
 * @param {any} name
 */
function matchesName(query, name) {
  const wanted = words(query);
  if (wanted.length === 0) return false;
  const have = words(name);
  return wanted.every((w) => have.some((h) => h.startsWith(w)));
}

// candidates: [{ candidateId, applicationId, jobId, status, name }] -> those whose name matches, by name then id.
/**
 * @param {any} query
 * @param {any[]} candidates
 * @param {any} limit
 */
function findNameMatches(query, candidates, limit) {
  return candidates
    .filter((/** @type {{ name: any; }} */ c) => c.name && matchesName(query, c.name))
    .sort((/** @type {{ name: string; candidateId: number; }} */ a, /** @type {{ name: any; candidateId: number; }} */ b) => a.name.localeCompare(b.name) || (a.candidateId < b.candidateId ? -1 : 1))
    .slice(0, limit);
}

module.exports = { matchesName, findNameMatches };

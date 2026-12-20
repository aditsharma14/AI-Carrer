// Grounding for retrieval-backed answers (task 2).
//
// A reply may cite the background it used as [c:<id>], where <id> is the id of a chunk that was
// RETRIEVED FOR THIS TURN. A citation to anything else is fabricated, and the reply is replaced by
// an abstention. A reply that cites nothing when context was supplied is allowed (it may be a
// clarifying question), but a reply that makes claims while no context was retrieved is not checked
// here: callers pass supported:false to abstain.
const CITATION = /\[c:([A-Za-z0-9_.:-]+)\]/g;
const ABSTAIN_REPLY = "I don't have enough information in your background to answer that reliably. Could you tell me more?";

const extractCitations = (/** @type {string} */ reply) => [...new Set([...String(reply || '').matchAll(CITATION)].map((m) => m[1]))];

/**
 * @param {any} reply
 */
function verifyCitations(reply, /** @type {any} */ retrieved = []) {
  const known = new Set(retrieved.map((/** @type {any} */ c) => String(c.id)));
  const cited = extractCitations(reply);
  const invalid = cited.filter((id) => !known.has(id));
  return { ok: invalid.length === 0, cited, invalid };
}

// Faithfulness: every sentence that cites a chunk must be supported by THAT chunk, as decided by
// `judge(claim, evidence) -> boolean | Promise<boolean>`. Tests pass a scripted judge. The real-model
// slot (makeModelJudge) asks an LLM; it is NOT executed in CI (see docs/AI_LAB_RESULTS.md).
/**
 * @param {any} reply
 * @param {{ map: (arg0: (c: any) => any[]) => Iterable<readonly [any, any]> | null | undefined; }} retrieved
 * @param {(arg0: string, arg1: any) => any} judge
 */
async function checkFaithfulness(reply, retrieved, judge) {
  const byId = new Map(retrieved.map((/** @type {{ id: any; text: any; }} */ c) => [String(c.id), c.text]));
  const unsupported = [];
  let checked = 0;
  for (const sentence of String(reply || '').split(/(?<=[.!?])\s+/)) {
    for (const id of extractCitations(sentence)) {
      if (!byId.has(id)) continue; // a bad id is verifyCitations' failure, not the judge's
      checked += 1;
      const claim = sentence.replace(CITATION, '').trim();
      if (!(await judge(claim, byId.get(id)))) unsupported.push({ id, claim });
    }
  }
  return { faithful: unsupported.length === 0, checked, unsupported };
}

/**
 * @param {(arg0: string) => string | PromiseLike<string>} ask
 */
function makeModelJudge(ask) {
  // ask(prompt) -> string. Real-model slot, not executed in CI.
  return async (/** @type {any} */ claim, /** @type {any} */ evidence) => /^\s*yes\b/i.test(await ask(`Evidence:\n${evidence}\n\nClaim: ${claim}\n\nIs the claim fully supported by the evidence? Answer yes or no.`));
}

// The gate used on a model reply: abstain when nothing was retrieved for a question that needs
// grounding, or when any cited id was not retrieved.
/**
 * @param {any} reply
 * @param {string | any[] | undefined} retrieved
 */
function groundReply(reply, retrieved, { needsGrounding = false } = {}) {
  const v = verifyCitations(reply, retrieved);
  if (!v.ok) return { reply: ABSTAIN_REPLY, abstained: true, reason: 'unretrieved_citation', invalid: v.invalid };
  if (needsGrounding && /** @type {any} */ (retrieved).length === 0) return { reply: ABSTAIN_REPLY, abstained: true, reason: 'no_context' };
  return { reply, abstained: false, cited: v.cited };
}

module.exports = { extractCitations, verifyCitations, checkFaithfulness, makeModelJudge, groundReply, ABSTAIN_REPLY };

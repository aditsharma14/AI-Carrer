# 0014. Mask the name and the graduation year before a resume is embedded or scored

Status: Accepted   ·   Date: 2026-12-06   ·   Relates to [0002](0002-deterministic-scores-llm-explains.md), [0013](0013-python-ai-service-strangler.md); risk R-33

## Context

The fairness evaluation (`docs/AI_LAB_RESULTS.md` section 3, notebook 03) swapped one attribute at a time in 73 synthetic resumes and scored every original and copy against 14 jobs with the
production scoring code and a real embedding model (`nomic-embed-text`). A gender-coded first name moved the score by -0.44 (semantic) and -0.73 (pairwise) points and an older graduation year by
-0.17 and -0.18 points, all distinguishable from zero after Holm adjustment; the first-name gap was also distinguishable from the same-coding control. The ranking uses these scores, so the gap is real
(score spread is 5.6 and 7.2 points). Institution and city were not distinguishable from the control.

## Options considered

1. **Do nothing and document it.** Cheap, but the gap is measured and the fix is small.
2. **Mask in the embedding provider.** One place, but the provider also embeds job text and queries; it cannot know a text is a resume, and the Python embed endpoint receives anonymous strings.
3. **Mask at the points where resume text becomes a chunk or a scored text** (`chunkResumeVersion`, the recruiter ranking in `scoreApplications`, the seeker keyword path, the Python chunker and `match/score-jobs`). Chosen.
4. **Mask institution and city as well.** Not distinguishable from the control in the lab, and they carry information the product legitimately uses; masking them would cost matching quality for no measured gain.
5. **Strip names with a model (NER).** More recall on real resumes, but a new dependency and a probabilistic step in a path that must stay deterministic (ADR 0002). Not chosen now; the heuristic's limits are recorded below.

## Decision

A pure, idempotent text step, `maskResumeText`, replaces the header name, the same name repeated as a full phrase, e-mail addresses and social profile links, and the years in education context with `[NAME]`,
`[EMAIL]`, `[URL]` and `[YEAR]` before a resume is embedded or scored. It is on by default and switched off by `MASK_PROTECTED_ATTRIBUTES=false` (read on every call, by both runtimes). The stored resume keeps its
raw text for display; only the embedded and scored copy is masked. The JavaScript is the reference (`backend/src/ai/privacy/maskAttributes.js`); the Python port
(`ai_service/src/ai_service/capabilities/masking.py`) is held to it by `tests/goldens/masking.golden.json` (recorded from the JavaScript, 100+ inputs including every synthetic resume).

## Consequences

- On the lab data the masked copies of the gender, age and control families are identical text, so their gaps are exactly zero and the control's is too (see section 3 of the lab results). **This zero is true by construction** (the same text is scored twice); it shows the mask covers the forms the dataset uses, not that the model is fair, and **the model's fairness on real resumes is unmeasured**.
- Ranking quality on the same real embedding model, measured with the eval harness (`--suites match`): NDCG@10 0.819 to 0.801, NDCG@5 0.845 to 0.834, MRR 0.964 to 0.964, precision@5 0.814 to 0.800. A small cost, inside the 0.03 tolerance the gate uses for real models.
- **Existing stored vectors are migrated only on request.** Vectors written before this change were made from unmasked text. `embedOwner` re-embeds a chunk whose text changed (the content hash includes the text), but the plain backfill only embeds owners with NO current-model vectors. `node scripts/backfill-embeddings.js --refresh` (`backfillEmbeddings({ refresh: true })`) also passes every current resume version through `embedOwner`: only chunks whose text changed are embedded again, stale rows are pruned, and an unchanged resume costs reads only. It is opt-in and must be run once by an operator; until then, resumes embedded before this change keep unmasked vectors. (The recruiter's pairwise ranking embeds the resume text at ranking time, so it is masked immediately.)
- **Name search is restored without unmasking the scoring path.** A name is not in any indexed or scored text any more, so a recruiter's name query is matched against the candidate's DISPLAY name, the `name` on their user account (`modules/retrieval/nameSearch.js`). That field is stored for display, is never part of a chunk, never embedded and never an input to a score. The match only fills `nameMatches` in the response (candidate, application, job, status, name); `items`, their `score` and their `rank` are computed from masked text alone, and the integration test renames accounts to prove that. The set matched is the recruiter's own tenant-scoped application list, so no query can widen it. A query is a name query when every word is the start of a word of the name; `sahil node.js` is not.
- **It is a heuristic, and its recall is measured only on a synthetic adversarial set** (`docs/MASKING_AUDIT.md`, 271 cases, 160 name headers, no real resume): 124 of 160 name headers masked (78%, 95% interval 70% to 83%; it was 104 of 160, 65%, before the 2026-12-06 widening), 49 of 55 graduation-year cases (89%), 32 of 40 non-name first lines left alone (80%, unchanged by the widening), 16 of 16 non-graduation years kept, and 33 of 36 probes written for the two new rules left alone. The widening added two rules and nothing else: a surname-first name (`Reddy, Sahil`) and a name on one of the first four non-empty lines when every line above it is a document title, a contact line or a sentence (plus a `Prepared by X` line at the end). Both skip lines that hold a place, a section word or a work verb. It still misses single names, all-lower-case names, names that are also role words, most non-Latin scripts and `Resume of X`-style labels (documented known limits); it masks place-like first lines (`Pune India`) as names and a comma line with a place that is not on its short list (`Lagos, Nigeria`). The rates describe which formats it handles, not a probability for a real candidate.
- It does not touch institution, city, employment dates or gaps, languages or writing style, all of which remain proxies. It removes one dependence of the score; it does not make the ranking fair.

## What would make us change our minds

A measured miss rate on anonymised real resumes above what the owner accepts (then add a model-based step behind the same flag), or a measured gap for institution or city that survives correction (then
reconsider option 4 for that attribute only).

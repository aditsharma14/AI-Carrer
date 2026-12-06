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

- On the lab data the masked copies of the gender, age and control families are identical text, so their gaps are exactly zero and the control's is too (see section 3 of the lab results).
- Ranking quality on the same real embedding model, measured with the eval harness (`--suites match`): NDCG@10 0.819 to 0.801, NDCG@5 0.845 to 0.834, MRR 0.964 to 0.964, precision@5 0.814 to 0.800. A small cost, inside the 0.03 tolerance the gate uses for real models.
- **Existing stored vectors are NOT migrated.** Vectors written before this change were made from unmasked text, and their stored chunk text still contains the name. `embedOwner` re-embeds a chunk whose
  text changed (the content hash includes the text), so a resume version embedded again after this change gets masked vectors; but the backfill (`node scripts/backfill-embeddings.js`) only embeds owners with
  NO vectors under the current model, so it leaves existing resumes alone. Until a refresh pass exists, the seeker and recruiter vector scores for resumes embedded before this change still use unmasked vectors.
  (The recruiter's pairwise ranking embeds the resume text at ranking time, so it is masked immediately.)
- Candidate search matches against chunk text, so a recruiter who searches for a candidate's NAME no longer finds the resume by it (the name is not in the indexed text). Searching by skills and experience is unaffected.
- **It is a heuristic.** A name is recognised only on the first non-empty line (optionally after `Name:`), as two to four capitalised words that are not role, organisation or skill words; a name elsewhere, or one that is also a role word, passes through. A year is masked only in an education clause or section; years written in unusual ways or in an unlabelled section pass through. Recall on real resumes is not measured.
- It does not touch institution, city, employment dates or gaps, languages or writing style, all of which remain proxies. It removes one dependence of the score; it does not make the ranking fair.

## What would make us change our minds

A measured miss rate on anonymised real resumes above what the owner accepts (then add a model-based step behind the same flag), or a measured gap for institution or city that survives correction (then
reconsider option 4 for that attribute only).

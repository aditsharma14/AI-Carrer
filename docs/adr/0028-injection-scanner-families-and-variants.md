# 0028. The injection scanner matches technique families and normalised variants, and the Python port is generated from the JavaScript patterns

Status: Accepted   ·   Date: 2026-12-20

## Context

Held-out measurements showed the first-pass scanner caught 3 of 20 and 1 of 30 unseen attacks (`docs/evidence/injection-before-heldout2.txt`): it matched exact phrasings. Attackers paraphrase, switch language and obfuscate. A classifier model would need training data and a runtime we do not have on the free tier, and would add a model that itself reads attacker text.

## Decision

Stay with deterministic rules, but write them per technique family (supersession, stop-following, persona games, delimiter markup, confidential-data requests, tool requests, reply framing, social pressure, notices to screeners, rank-me) plus the override family in Spanish, French, German, Portuguese and Italian, and test every sentence in four forms: as written, NFKC-normalised with invisible characters removed and look-alike digits read as letters, with spaced-apart letters rejoined, and with base64 text decoded. Rules are tested per sentence, so a hit removes that sentence and nothing around it. The Python scanner imports its second-pass patterns from `injection_extra.py`, which is generated from the JavaScript source, so the two cannot drift apart by retyping; the shared goldens and the parity tests check that they agree.

## Consequences

Measured after the pass: held-out set 2 1 of 30 to 29 of 30, set 1 3 of 20 to 9 of 20, 0 false positives on 70 benign snippets (`docs/evidence/injection-after-first-pass.txt`). These numbers are optimistic because one author wrote the sets and the rules (`docs/TECHNICAL_DEBT.md`, OBS-A10); the scanner remains one layer, behind prompt framing, grounding and approval for write tools.

## Enforced by

- Commit subject: "feat: injection scanner second pass"
- Tests: `backend/test/injectionHeldOut.test.js`, `backend/test/injectionGuard.test.js`, `backend/test/injectionCorpus.test.js`, `ai_service/tests/parity/test_security_parse.py`

## Revisit when

a blind third set (written by someone who has not seen the rules) scores under 50%, or false positives appear on real resumes.

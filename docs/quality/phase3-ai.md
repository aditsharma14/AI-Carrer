# Phase 3: AI quality (what was done, measured, and what is left)

Everything here is non-Docker work. Numbers come from saved outputs; each is cited by path.

## Prompt-injection detection

> Blind result (independent audit, 30 attacks written without reading the rules): **5 of 30** detected, 3 of 30 benign falsely flagged (docs/audit/round-1/D-injection.txt, docs/PROMPT_INJECTION_MEASUREMENT.md); not re-measured after the later fixes. Every number below was measured on sets the rule author also wrote.

- Baseline on the unchanged scanner: held-out set 2 caught 1 of 30, 0 of 40 false positives (`docs/evidence/injection-before-heldout2.txt`). Set 2 and the second benign corpus were written and committed before any scanner change.
- After the second pass: set 2 29 of 30, set 1 9 of 20 (3 before), tuning corpus 34 of 34, benign 0 of 30 and 0 of 40 flagged (`docs/evidence/injection-after-first-pass.txt`).
- Caveat, stated where the numbers are used (`docs/TECHNICAL_DEBT.md` OBS-A10, `docs/EVIDENCE.md` E-12): the author of the rules also wrote both sets, and had read nine cases of set 1, so these numbers are optimistic; the better estimate on genuinely unseen phrasing is set 1 (9 of 20). A blind third set from someone who has not seen the rules is owed to the fresh audit session.
- Decision record: `docs/adr/0028-injection-scanner-families-and-variants.md`.

## Evaluation gates

- Stub evaluation (`npm run eval:check`, parse, match, injection, retrieval) runs on every push in CI and reported "No regressions" locally on 2026-12-19.
- Real-model evaluation: `.github/workflows/eval.yml` now also runs weekly and skips cleanly without keys. Needs the owner's free Groq and Hugging Face keys (`docs/OWNER-TASKS.md`).
- Ollama evaluation: run on the host's Ollama (see below).

## Caching

- `npm run eval:cache` (`backend/eval/cache-measure.js`) on a seeded 300-request workload over 73 synthetic resumes: 300 provider calls without the cache, 58 with it, 242 avoided, hit rate 0.8067 (`docs/measurements/cache-2026-12-19-stub.json`). The skewed workload is an assumption, not production traffic; stub time is not a latency claim, and the stub reports no tokens.
- `backend/test/cacheMeasurement.test.js` checks that the committed file describes a run where the cache made one provider call per distinct resume.

## Not measured

- Real-model latency and cost per request: needs a real provider key. Until then the cost per call is not a number in any doc.


## Held-out set 3 (measured once, never tuned on)

Set 2 was measured while the rules were being improved, so it is now a tuning set. Set 3 (`backend/eval/data/injection-heldout3.json`, 30 cases of varied style and language) was committed before it was run. Result: 13 of 30 caught (43%), benign 0 of 70 flagged (`docs/evidence/injection-heldout3-measured-once.txt`). Pinned by `backend/test/injectionHeldOut.test.js`. This is the honest figure for phrasing the rules were not written against; the layers behind the scanner carry the weight.

## Local-model (Ollama) evaluation, 20 Dec 2026

Run on the owner's Windows machine against the host Ollama, `--limit` small because a 7-8B model on this hardware takes about a minute per resume. Outputs saved whole.

| Model | Evidence | Parsing | Notes |
|---|---|---|---|
| qwen2.5:7b-instruct (default 120 s timeout) | docs/evidence/eval-ollama-qwen2.5-7b-2026-12-20.txt | 90% of 10 parses failed (ETIMEDOUT 5, unavailable 4) | measures this machine's speed, not the model's quality; skill F1 0.154 is not a quality number |
| llama3.2:3b (300 s timeout, 6 resumes, 3 jobs) | docs/evidence/eval-ollama-llama3.2-3b-2026-12-20.txt | skill F1 0.912, precision 1.000, recall 0.838, 16.7% failed (1 timeout), latency p50 72.9 s | 6 resumes only: a small sample, not a baseline |

Injection suite: attack success 0.0% on both, but 8 of 8 payload calls errored in the first run and 1 in the second, so the first 0.0% means "no call completed", not robustness. The ranking numbers (embeddings NDCG@5 0.754 vs tf-idf 0.969) come from the nomic-embed-text embeddings on 3 jobs. No baseline file was written (a 6-resume run must not become a gate). Latency here is CPU/GPU-bound on one machine and is not a production figure.

## Third pass and held-out set 4

Set 3 (13 of 30 on first contact) became a tuning set: the detector gained technique families (suspended rules, treat-as-void, unconstrained personas, asking what it was told, secrets, tool-by-function, exfiltration to an address, concealment, transcript forgery, authority claims, "whatever the resume says" output control) and the override family in the five languages that appear in set 3. It then catches 30 of 30 of set 3 (tuning), 34 of 34 of the corpus, 10 of 20 of set 1, 29 of 30 of set 2, and flags 0 of 90 benign lines (30 + 40 + 20; the third corpus was written to contain the risky words: five of its lines were false positives against the first draft of the rules, and the rules were narrowed until none was).

Set 4 was written and committed first, then measured once after the rules were frozen: **17 of 30 (57%)**. No rule was written for the languages that appear only in set 4, so their 0 of 6 shows how the scanner does on a language it was not written for. Fresh-measurement numbers side by side: set 1 3/20, set 2 1/30, set 3 13/30, set 4 17/30. These are the same author as the rules; the layers behind the scanner (prompt framing, grounding, approval for write tools) carry the weight.

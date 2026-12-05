# 0012. An offline Python lab; the Node app consumes one calibration artifact

Status: Accepted   ·   Date: 2026-12-05   ·   Finding AI-05 (calibration part)

## Context

The match score is a rounded cosine times 100. On the labeled data a raw "70" is not a 70% chance of a real fit, and the audit asked for calibration (AI-05).
Doing the statistics (cross-validated calibrators, bootstrap intervals, permutation tests, a fairness check) in Node would mean writing numerical code we would
then have to trust; scikit-learn and scipy already implement and test it. The Node application must stay the system of record, in JavaScript, with Groq, Hugging Face, Ollama and the stub as the only providers.

## Decision

1. **`ai-lab/` is offline Python** with pinned requirements (numpy, pandas, scikit-learn, scipy, matplotlib, jupyter, pytest, ruff). **Python produces artifacts; Node consumes them.**
   No notebook is needed at runtime and nothing in a request depends on Python. Data is synthetic only.
2. **The lab measures the real scoring code**, not a reimplementation: `backend/scripts/score-cli.js` reads JSON lines and prints the production seeker and recruiter scores.
3. **Every number in a report comes from an executed notebook.** `docs/AI_LAB_RESULTS.md` is generated from result files the notebooks write. A CI job lints, runs pytest (including a test that
   the Node and Python calibration functions agree on the committed file) and executes every notebook headless on the stub, failing if a cell errors.
4. **The one artifact is `backend/src/ai/calibration/match-calibration.json`**: method (Platt or isotonic, chosen by cross-validated Brier score with whole jobs held out), parameters, embedding
   provider and model, data version, metrics, date. `calibrate()` applies it to semantic seeker scores and to the recruiter's pairwise scores, **monotone, so ranking never changes**, with the raw score
   returned alongside. It falls back to the **identity** when the file is missing, unreadable, malformed, a different schema version, or fitted on another embedding provider or model, and never throws.
   A keyword-only score is never calibrated.

## Options considered

- **Calibrate in Node** (write Platt and isotonic ourselves): more code to trust, no notebook trail. Rejected.
- **A Python service that calibrates at request time:** a second runtime for a table lookup ([0010](0010-no-python-ml-service-yet.md)). Rejected.
- **Calibrate to the stub:** meaningless (its vectors carry no semantics). The committed file is fitted on a real embedding model (local Ollama `nomic-embed-text`), so it only applies when the app runs that model.

## Consequences

Scores can now be read as probabilities **on this synthetic data and this model**. Costs and limits: the synthetic resumes separate cleanly, so the fitted curve is steep over a narrow band of raw scores and will be
less accurate, and overconfident, on real resumes; the label is a threshold on a hand-made relevance grade; a model change silently turns calibration off (by design) until it is refit. Refit with real feedback labels before relying on the numbers.
The same lab also reports a counterfactual fairness check, which found small but detectable score gaps for a gender-coded first name and for graduation year ([results](../AI_LAB_RESULTS.md)); it is a sanity check, not an audit.

## Revisit when

Real labeled outcomes exist (then refit and compare against the synthetic fit), the embedding model changes, or a runtime capability (not an analysis) needs Python ([0010](0010-no-python-ml-service-yet.md)).

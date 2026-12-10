# Differential testing: JavaScript vs Python (task 10)

- **What:** 500 seeded generated inputs (words, punctuation, unicode, astral emoji, CRLF, names, graduation years, ranking lists) run through the production JavaScript by `backend/scripts/record-differential.js`; `ai_service/tests/parity/test_differential.py` replays them through the Python ports.
- **Compared (8 outputs per input, 4000 comparisons):** tokenize, coverage, term spans, chunking (10% long multi-chunk texts), canonical skill, attribute masking, stub embedding, reciprocal rank fusion. Exact equality, including floats.
- **Result:** 9/9 tests pass locally on the first run (`python -m pytest tests/parity/test_differential.py`): no divergence found on this input distribution. CI regenerates the golden and fails on any diff, so the JS side cannot drift silently.
- **Contracts:** every AI-service endpoint (8) has request and response schemas plus valid and invalid examples; both `ai_service/tests/service/test_contracts.py` and `backend/test/aiServiceContract.test.js` check them (existing tests).
- **Not covered:** BM25 scores, the calibration and scoring paths and the agent loop are covered by the curated goldens (`tests/goldens`), not by generated inputs. The generator is a fixed word list, not a coverage-guided fuzzer (task 11).

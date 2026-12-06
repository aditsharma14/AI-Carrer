# Changes to the committed eval baselines

A baseline is what `npm run eval:check` compares a run against. JSON has no comments, so each deliberate rewrite is recorded here, with the reason and the old and new values.

## 2026-12-06: `stub__stub__stub__stub.json`, three `match.*` metrics (R-33, ADR 0014)

**Why.** Resume text is now masked (name, e-mail and profile links, graduation year) before it is embedded or scored. The stub embedder is a hash of the text and close to random, so its match metrics
moved with the text it embedded, not because ranking got worse. Nothing else in the baseline moved (parse, injection and every retrieval metric are bit-identical).

| metric | old | new |
|---|---|---|
| `match.ndcg10` | 0.1267478708302423 | 0.07747666466680316 |
| `match.mrr` | 0.2525617239902954 | 0.1496039674611103 |
| `match.precision5` | 0.07142857142857142 | 0.05714285714285715 |

**What the real model shows** (`node eval/run.js --provider stub --embedding ollama --suites match`, `nomic-embed-text`, same data, masking off then on; the stub provider only means the chat model is not used):

| ranker row "this system (embeddings)" | masking off | masking on |
|---|---|---|
| NDCG@5 | 0.845 | 0.834 |
| NDCG@10 | 0.819 | 0.801 |
| MRR | 0.964 | 0.964 |
| precision@5 | 0.814 | 0.800 |

The cost on the real model is at most 0.018 on any metric, inside the 0.03 tolerance the gate uses for real models. That is the evidence that the stub drop is noise of an embedder that is
nearly random, but it is one model on synthetic data; it is not a guarantee for another model or for real resumes.

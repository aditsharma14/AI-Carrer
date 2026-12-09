# RAG evaluation

Generated from `docs/measurements/rag-eval-2026-12-09-stub.json`, written by `npm run eval:rag` (`backend/eval/rag-eval.js`, suite `backend/eval/suites/ragEval.js`). CI runs it on every push (`backend` job) and `backend/test/ragEval.test.js` asserts floors.

## Method

- 110 synthetic queries (9 per job, 2-3 required skills each, three phrasings, seeded), over 73 synthetic resumes.
- Label: a resume is relevant when its gold skill list covers every queried skill (binary).
- 95% percentile bootstrap over queries (2000 resamples, seeded); variants compared with a paired bootstrap against bm25 at the production 800-character chunk size.
- Adoption rule: a variant is adopted only if the paired interval excludes zero on the improving side; otherwise it is "not shown".

## Caveat: the stub embedder

This run used the **stub embedder, whose vectors carry no semantics.** Therefore:

- **NOT evidence of retrieval quality:** `dense`, `hybrid`, `hybrid+rerank`. Their low scores reflect the stub, not dense retrieval or fusion in general. No conclusion about them (good or bad) may be drawn from this file.
- **Evidence (lexical only, on this synthetic data):** `bm25`, `bm25@400`, `bm25@1600`. They need no embedder.
- Reranker: a term-coverage baseline, not a cross-encoder; its result is also unrepresentative because it reorders a stub-fused list.

## Results

| variant | MRR | nDCG@10 | recall@10 | evidence? |
|---|---|---|---|---|
| bm25 | 0.890 [0.839, 0.934] | 0.837 [0.795, 0.877] | 0.908 [0.869, 0.941] | yes |
| dense | 0.260 [0.198, 0.328] | 0.140 [0.108, 0.174] | 0.161 [0.128, 0.197] | NO (stub) |
| hybrid | 0.604 [0.534, 0.672] | 0.490 [0.448, 0.533] | 0.631 [0.578, 0.685] | NO (stub) |
| hybrid+rerank | 0.833 [0.776, 0.887] | 0.769 [0.722, 0.814] | 0.846 [0.800, 0.889] | NO (stub) |
| bm25@400 | 0.870 [0.820, 0.917] | 0.810 [0.764, 0.851] | 0.880 [0.837, 0.919] | yes |
| bm25@1600 | 0.890 [0.839, 0.934] | 0.835 [0.792, 0.875] | 0.901 [0.863, 0.935] | yes |

Paired nDCG@10 difference against bm25@800:

| variant | delta | 95% interval | verdict |
|---|---|---|---|
| dense | -0.698 | [-0.749, -0.643] | worse |
| hybrid | -0.347 | [-0.395, -0.300] | worse |
| hybrid+rerank | -0.068 | [-0.106, -0.029] | worse |
| bm25@400 | -0.027 | [-0.043, -0.014] | worse |
| bm25@1600 | -0.002 | [-0.006, 0.001] | not shown |

No variant is adopted. Chunk size 400 is measurably worse than 800 for bm25; 1600 is "not shown" to differ.

## Not measured

- Any real embedding model (see `docs/RETRIEVAL_RESULTS.md` for a one-off Ollama nomic-embed-text run on a different, smaller query set).
- A cross-encoder reranker.
- Non-synthetic queries or relevance judged by humans.
- Real-model slot: `npm run eval:real` (task 5), not executed.

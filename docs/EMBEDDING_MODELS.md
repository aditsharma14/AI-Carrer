# Embedding models and the cost of the Node/Python boundary

Every figure here comes from a committed measurement file; none is estimated. Regenerate with the commands shown.

## The model the service can run: all-MiniLM-L6-v2 on ONNX Runtime

`AI_SERVICE_EMBEDDING_BACKEND=onnx` loads `sentence-transformers/all-MiniLM-L6-v2` (revision `1110a243`, 384 dimensions, `onnx/model.onnx`) with
ONNX Runtime and the `tokenizers` library, lazily on the first `POST /v1/embed` (so `/health` and `/ready` stay fast and
never load it). **No PyTorch**: a CPU torch wheel is several hundred MB and imports slowly, which on a free-tier host means a larger image, a
longer cold start and more memory for a 22M-parameter model. ONNX Runtime plus `tokenizers` is a small fraction of that. The model is an
optional install (`requirements-onnx.txt`); the default is the deterministic **stub**, which is what every test and the default CI jobs use, so
CI never downloads a model. A manual/weekly workflow (`.github/workflows/embedding-model.yml`) runs the real model.

## Retrieval quality, reported separately (never mixed)

Same synthetic data (28 scorable queries, 73 resumes, data version `c1bf807fb68d`), same lexical rows. The two embedding runs are **different models
run by different implementations**; the tables below are a rough picture. The comparison with intervals is notebook 06 (section 6 of
[AI_LAB_RESULTS.md](AI_LAB_RESULTS.md)): the paired difference (ONNX minus Ollama, query by query, cluster bootstrap over jobs, Holm-adjusted over six
comparisons) is within noise for every method and metric: no comparison supports calling either model better. Embeddings nDCG@10 differs by +0.002
[-0.039, +0.047]; hybrid nDCG@10 by +0.001 [-0.021, +0.024]. With 28 queries that means "not shown", not "equal".

**ONNX all-MiniLM-L6-v2, Python implementation** (`python-retrieval-onnx-2026-12-05.json`, `python tools/run_retrieval_eval.py --backend onnx`):

| method | nDCG@10 | recall@10 | MRR |
|---|---|---|---|
| keyword | 0.843 | 0.926 | 0.810 |
| tfidf | 0.881 | 0.871 | 0.946 |
| bm25 | 0.902 | 0.884 | 0.955 |
| embeddings | 0.812 | 0.809 | 0.954 |
| hybrid | 0.890 | 0.888 | 0.971 |

**Ollama nomic-embed-text, JavaScript implementation** (`retrieval-2026-12-04-ollama-nomic-embed-text.json`, the earlier measurement, unchanged):

| method | nDCG@10 | recall@10 | MRR |
|---|---|---|---|
| keyword | 0.843 | 0.926 | 0.810 |
| tfidf | 0.881 | 0.871 | 0.946 |
| bm25 | 0.902 | 0.884 | 0.955 |
| embeddings | 0.810 | 0.784 | 0.964 |
| hybrid | 0.889 | 0.889 | 0.955 |

The keyword, tf-idf and BM25 rows are identical in the two tables, which is the parity of the two implementations showing up in real measurements. Only
the `embeddings` and `hybrid` rows depend on the model.

## What the boundary costs

`python tools/measure_boundary.py --ollama` (`boundary-2026-12-05.json`). One machine, loopback HTTP, threaded werkzeug server, 15 calls per row (5 for ONNX and
Ollama), median and p95 wall clock. These are costs of the boundary on a laptop, not production numbers.

**Vectors in** (what Node sends behind `AI_SERVICE_MATCH`): `POST /v1/match/score-jobs`, one resume against a page of jobs.

| vectors from | jobs | request bytes | response bytes | median ms | p95 ms |
|---|---|---|---|---|---|
| stub (64-d) | 5 | 17,010 | 732 | 3.53 | 22.08 |
| stub (64-d) | 14 | 44,738 | 2,025 | 4.22 | 30.22 |
| onnx all-MiniLM-L6-v2 (384-d) | 5 | 95,108 | 732 | 8.53 | 30.21 |
| onnx all-MiniLM-L6-v2 (384-d) | 14 | 250,952 | 2,025 | 14.87 | 34.27 |
| ollama nomic-embed-text (768-d) | 5 | 115,371 | 732 | 9.36 | 27.89 |
| ollama nomic-embed-text (768-d) | 14 | 304,288 | 2,025 | 16.9 | 36.3 |

**Text in** (`POST /v1/embed`, what `EMBEDDING_PROVIDER=aiservice` sends): 21 resume chunks from the eval data.

| backend | texts | request bytes | response bytes | first call ms | median ms | p95 ms |
|---|---|---|---|---|---|---|
| stub | 21 | 12,678 | 26,322 | 8.7 | 10.4 | 32.75 |
| onnx | 21 | 12,678 | 169,169 | 1517.0 | 1313.46 | 1360.44 |
| ollama nomic-embed-text (direct, for context) | 21 | 12,682 | 199,637 | n/a | 2308.48 | 4425.28 |

How to read this honestly:

- Sending vectors makes the request grow with the dimension: the same page of 14 jobs is 44,738 bytes at 64 dimensions, 250,952 at 384 and 304,288 at 768. The arithmetic itself is
  trivial; what this measures is mostly serialisation and a loopback hop. The JavaScript path does the same arithmetic in-process with no hop (its time was not measured here), so **no speed-up from the service is claimed**; the
  reason for the boundary is the one in ADR 0013 (one place for AI code and the lab), not performance.
- Sending **text** to `/v1/embed` keeps requests small (12,678 bytes for 21 chunks) and moves the cost to the response (vectors). Embedding time is dominated by the model, not the boundary:
  ONNX MiniLM took a median of 1313.46 ms for the batch on this CPU, and Ollama's nomic-embed-text 2308.48 ms for the same texts on the same machine
  (different model, different runtime; a single-machine, 5-call comparison, not a benchmark).

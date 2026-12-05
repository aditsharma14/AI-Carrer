# 0010. No Python ML service yet; Python stays in an offline lab

Status: Superseded by [0013](0013-python-ai-service-strangler.md)   ·   Date: 2026-12-05 (superseded the same day by the owner's decision)

## Context

The Node application can already do what a model service would be asked to do: call hosted or local models over HTTP (Groq,
Hugging Face, Ollama) for chat and for embeddings, search stored vectors, and rank with BM25 plus cosine fused by reciprocal rank
fusion. The question raised was whether to add a second runtime, a small Flask service, for one capability the Node code cannot do
well: a cross-encoder reranker or a small local embedding model (see also [0001](0001-modular-monolith.md), which weighed and
declined a separate Python AI service, and [0009](0009-persisted-embeddings-and-mongodb-vector-search.md)).

The rule for this task was: build it **only if it removes a real limitation**; otherwise write down why not and stop.

## What the evidence says

The offline lab (`ai-lab/`, [results](../AI_LAB_RESULTS.md)) measured retrieval on the synthetic labeled data with a real embedding model:

- The best method is already at the top of the synthetic scale (BM25 nDCG@10 about 0.90) and the data is easy: resumes are written from a small
  set of archetypes. There is little headroom to measure a reranker against, and no real labels to measure it on.
- Of the thirty pairwise comparisons between the five retrieval methods, only three survive Holm correction, and none of them is "hybrid beats BM25".
  Hybrid versus BM25 on nDCG@10 is a difference of about +0.013 with an interval that spans zero.
- **No cross-encoder or other reranker was measured.** Nothing in the repository shows that ranking quality, rather than label quality or data realism,
  is the limit, or that a reranker would change a recruiter's result.

So there is no demonstrated limitation that a Python service removes. The things the lab does need Python for (bootstrap and permutation statistics,
calibration fitting, notebooks) run offline and produce a JSON file; they are not runtime capabilities.

## Options considered

1. **A Flask reranking or embedding service** (ONNX or scikit-learn, no torch). Costs: a second runtime to build, patch and scan in the one-image
   deployment; an image of hundreds of megabytes for a model; cold start and memory on a free-tier host; a new network hop with its own timeout, auth,
   failure modes and degraded path in retrieval; a tenant-data boundary to defend (the Node side would have to filter by tenant before every call);
   contract tests on both sides. Benefit: unmeasured.
2. **Use what exists for the same effect**: a better embedding model through the existing Hugging Face or Ollama provider (a configuration change plus the
   existing backfill), judged by the existing retrieval suite. No new runtime. Not yet run for Hugging Face (needs a token).
3. **Do nothing now and set a bar for revisiting.** Chosen.

## Decision

Do not build `ml-service/`. Python remains **offline**: `ai-lab/` produces analyses and one artifact the Node app may read
([0012](0012-offline-python-lab-and-score-calibration.md)); nothing in the request path depends on it.

## If it is ever built (so the design is not lost)

- A single capability behind `POST /v1/rerank`, `/health`, `/ready`; stateless, no database, no tenant data beyond the call's own payload; the Node side
  filters by tenant **before** calling; request size and batch limits; an HMAC service token compared in constant time; structured logs that never contain
  request text; a non-root image with a pinned base; ONNX or scikit-learn, and torch only with a written justification.
- A feature flag (`ML_SERVICE_URL`); when unset or failing, retrieval takes the current JavaScript path and records a degraded count on `/metrics`. The
  service is never required. CI runs the smoke test with it up and with it down.

## What would change this decision (revisit when)

- A labeled set larger and less synthetic than today's shows, with a bootstrap interval that excludes zero, that a reranker (prototyped offline in
  `ai-lab/`) improves nDCG@10 by an amount that matters to recruiters, **and** the same gain is not available from a better embedding model through
  the existing providers.
- Or a capability appears that cannot be reached over HTTP from Node and is worth a second runtime (for example on-device inference required by a customer).
- And the host can carry the memory and image size.

## Consequences

No second runtime to operate; no new failure mode in retrieval. Cost: the hypothesis that reranking helps stays untested. The lab is where to test it first.

"""The retrieval evaluation, re-run on the Python implementation with the stub embedder, must reproduce the committed JavaScript
baseline (backend/eval/baselines/stub__stub__stub__stub.json) metric for metric: that is the end-to-end proof that chunking,
keyword, tf-idf, BM25, cosine and fusion agree, because any divergence in a ranking changes these numbers."""

from __future__ import annotations

import json

from tests.parity.conftest import approx, golden

from ai_service.capabilities.embeddings import stub
from ai_service.lab.data import REPO
from ai_service.lab.retrieval_eval import METHODS, keyword_scores, run_retrieval

BASELINE = REPO / "backend" / "eval" / "baselines" / "stub__stub__stub__stub.json"


def _embed(texts, _input_type):
    return stub.embed_many(list(texts))


def test_python_retrieval_eval_reproduces_the_committed_javascript_baseline(dataset):
    result = run_retrieval(dataset, _embed)
    baseline = json.loads(BASELINE.read_text(encoding="utf8"))["metrics"]
    checked = 0
    for method in METHODS:
        for key in ("ndcg10", "recall10", "mrr"):
            assert result["metrics"][f"{method}.{key}"] == approx(baseline[f"retrieval.{method}.{key}"]), f"{method}.{key}"
            checked += 1
    assert checked == 15


def test_keyword_baseline_matches_the_javascript_scores_exactly(dataset):
    expected = golden("taxonomy")["keywordBaseline"]
    for job in dataset["jobs"]:
        assert keyword_scores(job, dataset["resumes"]) == expected[job["id"]]


def test_canonical_skill_matches_the_javascript():
    from ai_service.capabilities.taxonomy import canonical_skill

    for case in golden("taxonomy")["canonical"]:
        assert canonical_skill(case["input"]) == case["canonical"], case["input"]

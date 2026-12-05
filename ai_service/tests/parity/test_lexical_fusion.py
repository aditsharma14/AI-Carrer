from __future__ import annotations

from tests.parity.conftest import approx, golden

from ai_service.capabilities.fusion import reciprocal_rank_fusion
from ai_service.capabilities.lexical import Doc, bm25_rank, coverage, term_spans, tokenize


def test_tokenize_matches_javascript_exactly():
    g = golden("lexical")
    for case in g["tokenize"]:
        assert tokenize(case["input"]) == case["tokens"], repr(case["input"])[:80]
    assert [tokenize(None), tokenize(None)] == g["tokenizeNull"]


def test_coverage_matches():
    for case in golden("lexical")["coverage"]:
        assert coverage(case["terms"], case["text"]) == case["value"]  # division of integers: exact


def test_term_spans_match_including_astral_characters():
    for case in golden("lexical")["termSpans"]:
        assert term_spans(case["text"], case["terms"], case["max"]) == case["spans"], repr(case["text"])[:60]


def _assert_ranked(actual, expected):
    assert [i for i, _ in actual] == [i for i, _ in expected], "the ORDER must be identical"
    for (_, a), (_, e) in zip(actual, expected, strict=True):
        assert a == approx(e)


def test_bm25_over_the_real_corpus_matches_order_exactly_and_scores_within_tolerance(dataset):
    from ai_service.capabilities.chunking import chunk_text

    g = golden("lexical")["bm25Corpus"]
    docs = [Doc(f"{r['id']}:{i}", c["text"]) for r in dataset["resumes"] for i, c in enumerate(chunk_text(r["text"]))]
    assert len(docs) == g["docs"]
    for q in g["queries"]:
        _assert_ranked(bm25_rank(q["text"], docs), q["ranked"])
    assert any(q["ranked"] for q in g["queries"]) and any(not q["ranked"] for q in g["queries"])  # the goldens cover both outcomes


def test_bm25_small_cases_including_ties_and_empty():
    g = golden("lexical")
    for case in g["bm25Small"]:
        _assert_ranked(bm25_rank(case["query"], [Doc(d["id"], d["text"]) for d in case["docs"]]), case["ranked"])
    assert [len(bm25_rank("node", [])), len(bm25_rank("", [Doc("a", "x")]))] == g["bm25Empty"]


def test_reciprocal_rank_fusion_matches_exactly():
    for case in golden("fusion")["cases"]:
        fused = reciprocal_rank_fusion(case["rankings"]) if case["k"] is None else reciprocal_rank_fusion(case["rankings"], case["k"])
        assert [(f.id, f.score, f.ranks) for f in fused] == [(f["id"], f["score"], f["ranks"]) for f in case["fused"]]

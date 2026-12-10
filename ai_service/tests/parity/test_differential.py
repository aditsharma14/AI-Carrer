"""Task 10: DIFFERENTIAL test. 500 seeded, generated inputs (backend/scripts/record-differential.js) run through the
production JavaScript; every Python port must agree. Tolerances as in conftest.py (exact for deterministic outputs)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from ai_service.capabilities.chunking import chunk_text
from ai_service.capabilities.embeddings import stub
from ai_service.capabilities.fusion import reciprocal_rank_fusion
from ai_service.capabilities.lexical import coverage, term_spans, tokenize
from ai_service.capabilities.masking import mask_resume_text
from ai_service.capabilities.taxonomy import canonical_skill

DOC = json.loads((Path(__file__).resolve().parents[1] / "goldens" / "differential.golden.json").read_text(encoding="utf8"))
CASES = DOC["cases"]


def test_the_golden_has_500_cases_and_covers_every_outcome():
    assert DOC["count"] == len(CASES) == 500
    assert any(c["tokens"] for c in CASES) and any(not c["tokens"] for c in CASES)
    assert any(len(c["chunks"]) > 1 for c in CASES)
    assert any(c["masked"] != c["maskIn"] for c in CASES)


@pytest.mark.parametrize("field", ["tokens", "coverage", "spans", "chunks", "skill", "masked", "vector", "fused"])
def test_python_matches_javascript_on_generated_inputs(field):
    bad: list[int] = []
    for i, c in enumerate(CASES):
        terms = tokenize(c["query"])
        got = {
            "tokens": lambda: tokenize(c["text"]),
            "coverage": lambda: coverage(terms, c["text"]),
            "spans": lambda: term_spans(c["text"], terms, 5),
            "chunks": lambda: chunk_text(c["long"], "text"),
            "skill": lambda: canonical_skill(c["skillIn"]),
            "masked": lambda: mask_resume_text(c["maskIn"], True),
            "vector": lambda: stub.embed(c["text"]),
            "fused": lambda: [{"id": f.id, "score": f.score, "ranks": f.ranks} for f in reciprocal_rank_fusion(c["rankings"])],
        }[field]()
        if got != c[field]:
            bad.append(i)
    assert not bad, f"{field}: {len(bad)} of {len(CASES)} differ, first case indexes {bad[:5]}"

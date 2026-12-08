"""ai_service.lab.scoring must give the scores the JavaScript scoring (score-cli.js, stub embedder) gave, masking on and off."""

import json

import pytest

from ai_service.lab.data import REPO  # noqa: I001
from ai_service.lab.scoring import masking, score_pairs

GOLDEN = json.loads((REPO / "ai_service" / "tests" / "goldens" / "pair_scores.golden.json").read_text(encoding="utf8"))


def _pairs():
    out = []
    for pid in GOLDEN["ids"]:
        rid, variant, jid = pid.split("|")
        out.append({"id": pid, "resume": GOLDEN["resumes"][f"{rid}|{variant}"], "job": GOLDEN["jobs"][jid]})
    return out


@pytest.mark.parametrize("mode", ["masked", "unmasked"])
def test_python_scores_equal_the_javascript_scores(mode):
    got = score_pairs(_pairs(), mask=mode == "masked")
    expected = GOLDEN[mode]
    assert set(got) == set(expected)
    wrong = {k: (got[k], expected[k]) for k in expected if [got[k]["semantic"], got[k]["pairwise"]] != expected[k]}
    assert not wrong, f"{len(wrong)} of {len(expected)} pairs differ, e.g. {dict(list(wrong.items())[:3])}"


def test_masking_changes_some_score_and_the_golden_knows_it():
    assert GOLDEN["masked"] != GOLDEN["unmasked"]


def test_masking_context_restores_the_environment(monkeypatch):
    import os

    monkeypatch.setenv("MASK_PROTECTED_ATTRIBUTES", "true")
    with masking(False):
        assert os.environ["MASK_PROTECTED_ATTRIBUTES"] == "false"
    assert os.environ["MASK_PROTECTED_ATTRIBUTES"] == "true"
    monkeypatch.delenv("MASK_PROTECTED_ATTRIBUTES")
    with masking(True):
        pass
    assert "MASK_PROTECTED_ATTRIBUTES" not in os.environ

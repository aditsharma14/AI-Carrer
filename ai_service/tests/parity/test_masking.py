"""R-33: the Python masking step against the JavaScript (goldens recorded by backend/scripts/record-goldens.js), plus known answers."""

from __future__ import annotations

import pytest
from tests.parity.conftest import golden

from ai_service.capabilities.chunking import chunk_resume_version
from ai_service.capabilities.masking import is_masking_enabled, mask_resume_text, mask_resume_version, mask_structured_data


def _json_like(value):
    """Drop None-valued keys: Python has one None where JavaScript has null and undefined (JSON keeps one, drops the other)."""
    return {k: v for k, v in value.items() if v is not None} if isinstance(value, dict) else value


def test_every_text_masks_exactly_like_the_javascript():
    cases = golden("masking")["texts"]
    assert len(cases) > 100  # the hand-written cases plus every synthetic resume
    for case in cases:
        assert mask_resume_text(case["input"], True) == case["masked"], repr(case["input"])[:80]


def test_structured_data_and_versions_mask_exactly_like_the_javascript():
    g = golden("masking")
    for case in g["structured"]:
        assert mask_structured_data(case["input"], True) == case.get("masked")  # JSON drops a JavaScript undefined
    for case in g["versions"]:
        assert _json_like(mask_resume_version(case["input"], True)) == _json_like(case.get("masked"))
        assert chunk_resume_version(case["input"]) == case["chunks"]  # the flag is ON by default, so chunks are of masked text


def test_names_given_from_elsewhere_mask_exactly_like_the_javascript():
    """Audit round 2, M1: the account's name is masked in the structured text; the same outputs as the JavaScript."""
    g = golden("masking")
    for case in g["textsWithNames"]:
        assert mask_resume_text(case["input"], True, case["names"]) == case["masked"], case["input"]
    for case in g["withNames"]:
        assert _json_like(mask_resume_version(case["input"], True, case["names"])) == _json_like(case.get("masked"))
        assert chunk_resume_version(case["input"], case["names"]) == case["chunks"]


def test_structured_free_text_is_masked_and_names_of_things_are_not():
    data = {
        "summary": "Priya Natarajan. Write to priya@example.org or call 9876543210.",
        "skills": ["Python", "mail priya@example.org"],
        "experience": [{"title": "Chef", "company": "Reddy Foods", "description": "Call +44 7700 900123"}],
        "education": [{"school": "Leeds", "degree": "BSc", "year": 2016}],
    }
    out = mask_structured_data(data, True, ["Priya Natarajan"])
    assert out["summary"] == "[NAME]. Write to [EMAIL] or call [PHONE]."
    assert out["skills"] == ["Python", "mail [EMAIL]"]
    assert out["experience"][0]["title"] == "Chef" and out["experience"][0]["company"] == "Reddy Foods"
    assert "7700" not in out["experience"][0]["description"]
    assert out["education"][0]["year"] == "[YEAR]"
    assert data["summary"].startswith("Priya")  # the input is not changed


def test_known_answers_without_the_golden():
    assert mask_resume_text("Sahil Reddy | sahil@example.com\nChef", True) == "[NAME] | [EMAIL]\nChef"
    assert mask_resume_text("BCA, Summit University (2014)", True) == "BCA, Summit University ([YEAR])"
    assert mask_resume_text("Brand Ambassador - Acme (2019-2021)\nSous Chef - Acme (2021-2023)", True).startswith(
        "Brand Ambassador - Acme (2019-2021)"
    )
    assert mask_resume_text("Java Developer\nSkills: Java, Go, Swift", True) == "Java Developer\nSkills: Java, Go, Swift"
    assert mask_resume_text("Reddy Foods\nBuilt APIs", True) == "Reddy Foods\nBuilt APIs"


def test_masking_is_idempotent_and_switchable(monkeypatch: pytest.MonkeyPatch):
    text = "Sahil Reddy\nEDUCATION: BCA, Summit University (2020)"
    once = mask_resume_text(text, True)
    assert mask_resume_text(once, True) == once
    assert mask_resume_text(text, False) == text
    assert is_masking_enabled() is True  # on by default
    monkeypatch.setenv("MASK_PROTECTED_ATTRIBUTES", "false")
    assert is_masking_enabled() is False
    assert mask_resume_text(text) == text
    assert chunk_resume_version({"rawText": text})[0]["text"] == text
    monkeypatch.delenv("MASK_PROTECTED_ATTRIBUTES")
    assert "Sahil" not in chunk_resume_version({"rawText": text})[0]["text"]


def test_raw_version_is_never_changed():
    version = {"rawText": "Sahil Reddy\nChef", "structuredData": {"education": [{"year": "2020"}]}}
    masked = mask_resume_version(version, True)
    assert masked["structuredData"]["education"][0]["year"] == "[YEAR]"
    assert version["structuredData"]["education"][0]["year"] == "2020"
    assert version["rawText"] == "Sahil Reddy\nChef"

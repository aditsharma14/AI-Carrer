"""Closing pass after audit round 2, item 1: real achievement lines that masking must not change (the same cases as the JavaScript test
backend/test/maskKeepCases.test.js, read from the same files)."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from ai_service.capabilities.masking import mask_resume_text

BACKEND = Path(__file__).resolve().parents[3] / "backend"
CASES = json.loads((BACKEND / "test" / "fixtures" / "maskingKeepCases.json").read_text(encoding="utf-8"))
ACHIEVEMENTS = re.findall(r"^  '(.*)',$", (BACKEND / "eval" / "heldout" / "achievementLines.js").read_text(encoding="utf-8"), re.M)


def test_the_frozen_set_was_read_whole():
    assert len(ACHIEVEMENTS) == 40


@pytest.mark.parametrize("text", [c["input"] for c in CASES["untouched"]] + ACHIEVEMENTS)
def test_real_content_is_left_alone(text: str):
    assert mask_resume_text(text, True) == text


@pytest.mark.parametrize("case", CASES["masked"])
def test_listed_addresses_are_still_masked(case: dict):
    assert mask_resume_text(case["input"], True) == case["output"]

"""R-33: the text the service scores a resume on has its name and graduation year masked, whatever Node sent."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest

from ai_service.service.blueprints import match as match_blueprint


def test_score_jobs_keyword_path_scores_masked_text(post: Callable[..., Any], monkeypatch: pytest.MonkeyPatch):
    seen: list[str] = []

    def spy(title: str, description: str | None, resume_text: str, matched: int, gaps: int) -> int:
        seen.append(resume_text)
        return 50

    monkeypatch.setattr(match_blueprint, "keyword_score", spy)
    payload = {
        "resumeSkills": ["Java"],
        "resumeText": "Sahil Reddy\nBackend Engineer\nEDUCATION: BCA, Summit University (2012)",
        "resumeVectors": [],
        "jobs": [{"id": "j1", "title": "Backend Engineer", "description": "Java", "skills": ["Java"], "vectors": []}],
    }
    response = post("/v1/match/score-jobs", payload)
    assert response.status_code == 200
    assert response.get_json()["results"][0]["scoreMethod"] == "keyword"
    assert seen == ["[NAME]\nBackend Engineer\nEDUCATION: BCA, Summit University ([YEAR])"]

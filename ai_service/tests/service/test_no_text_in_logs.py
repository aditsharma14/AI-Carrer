"""Logs carry request id, route, status and timing. They must never contain resume or message text."""

from __future__ import annotations

import logging

MARKER = "SECRET-RESUME-TEXT-7f3a"


class Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(self.format(record))


def attach(app) -> Capture:
    cap = Capture()
    from ai_service.service.logs import JsonFormatter

    cap.setFormatter(JsonFormatter())
    app.logger.addHandler(cap)
    return cap


def test_valid_request_logs_no_text(app, post):
    cap = attach(app)
    post("/v1/match/skills", {"resumeSkills": [MARKER], "jobSkills": [MARKER + "-job"]})
    assert cap.lines, "a request line is logged"
    assert all(MARKER not in line for line in cap.lines)
    assert '"route": "/v1/match/skills"' in cap.lines[0] and '"status": 200' in cap.lines[0]


def test_validation_failure_logs_and_returns_no_text(app, post):
    cap = attach(app)
    r = post("/v1/match/skills", {"resumeSkills": [MARKER, 5], "jobSkills": [], "extra": MARKER})
    assert r.status_code == 422
    assert MARKER not in r.get_data(as_text=True)
    assert all(MARKER not in line for line in cap.lines)


def test_unexpected_error_logs_no_text(app, post, monkeypatch):
    cap = attach(app)

    def boom(*_a, **_k):
        raise RuntimeError(f"failed on {MARKER}")

    monkeypatch.setattr("ai_service.service.blueprints.match.diff_skills", boom)
    r = post("/v1/match/skills", {"resumeSkills": [MARKER], "jobSkills": []})
    assert r.status_code == 500
    assert MARKER not in r.get_data(as_text=True)
    assert all(MARKER not in line for line in cap.lines)
    assert any("RuntimeError" in line for line in cap.lines)


def test_unauthorised_request_logs_no_text(app, client):
    cap = attach(app)
    client.post("/v1/match/skills", json={"resumeSkills": [MARKER], "jobSkills": []})
    assert all(MARKER not in line for line in cap.lines)

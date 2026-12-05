from __future__ import annotations

import time

from tests.service.conftest import SECRET

from ai_service.service import auth

OK = {"resumeSkills": ["Go"], "jobSkills": ["Go", "Rust"]}


def test_valid_signature_is_accepted(post):
    r = post("/v1/match/skills", OK)
    assert r.status_code == 200
    assert r.get_json() == {"matchedSkills": ["Go"], "gapSkills": ["Rust"]}


def test_missing_token_is_rejected(client):
    r = client.post("/v1/match/skills", json=OK)
    assert r.status_code == 401
    assert r.get_json()["error"]["code"] == "unauthorized"


def test_wrong_secret_is_rejected(post):
    assert post("/v1/match/skills", OK, secret="another-secret").status_code == 401


def test_malformed_token_is_rejected(post):
    for bad in ("garbage", "v2.1.abc", "v1.notanumber.abc", "v1.1700000000."):
        assert post("/v1/match/skills", OK, headers={auth.HEADER: bad}).status_code == 401


def test_signature_does_not_transfer_to_another_body_or_path(client):
    body = b'{"resumeSkills":[],"jobSkills":[]}'
    header = auth.sign(SECRET, "POST", "/v1/match/skills", body)
    other_body = b'{"resumeSkills":["x"],"jobSkills":[]}'
    h = {"Content-Type": "application/json", auth.HEADER: header}
    assert client.post("/v1/match/skills", data=other_body, headers=h).status_code == 401
    assert client.post("/v1/other", data=body, headers=h).status_code == 401


def test_stale_timestamp_is_rejected(client):
    body = b'{"resumeSkills":[],"jobSkills":[]}'
    old = auth.sign(SECRET, "POST", "/v1/match/skills", body, timestamp=int(time.time()) - 3600)
    r = client.post("/v1/match/skills", data=body, headers={"Content-Type": "application/json", auth.HEADER: old})
    assert r.status_code == 401


def test_unconfigured_secret_refuses_everything(client, app):
    from ai_service.service.app import create_app
    from ai_service.service.config import Settings

    c = create_app(Settings(secret="")).test_client()
    body = b"{}"
    h = {"Content-Type": "application/json", auth.HEADER: auth.sign("", "POST", "/v1/match/skills", body)}
    assert c.post("/v1/match/skills", data=body, headers=h).status_code == 401
    assert c.get("/ready").status_code == 503


def test_health_and_ready_are_open(client):
    assert client.get("/health").status_code == 200
    r = client.get("/ready")
    assert r.status_code == 200 and r.get_json()["capabilities"] == [
        "match.skills",
        "match.scoreJobs",
        "retrieval.hybrid",
        "embed.texts",
        "llm.complete",
        "resume.structure",
        "coach.complete",
        "agent.run",
    ]


def test_oversized_body_is_refused_before_it_is_parsed(post):
    big = {"resumeSkills": ["x" * 50] * 500, "jobSkills": []}  # well over the 20 kB test limit
    r = post("/v1/match/skills", big)
    assert r.status_code == 413
    assert r.get_json()["error"]["code"] == "payload_too_large"


def test_too_many_items_is_a_validation_error(post):
    r = post("/v1/match/skills", {"resumeSkills": ["a"] * 201, "jobSkills": []})
    assert r.status_code == 422
    assert r.get_json()["error"]["details"][0]["type"] == "too_long"


def test_non_json_is_refused(post):
    r = post("/v1/match/skills", raw=b"resumeSkills=Go", headers={"Content-Type": "text/plain"})
    assert r.status_code == 415


def test_request_id_is_propagated_and_generated(post):
    assert post("/v1/match/skills", OK, headers={"X-Request-Id": "req-abc-123"}).headers["X-Request-Id"] == "req-abc-123"
    generated = post("/v1/match/skills", OK, headers={"X-Request-Id": "bad id with spaces"}).headers["X-Request-Id"]
    assert generated and "bad id" not in generated

"""The schema files in contracts/ are the single source of truth. The service must accept every valid example and produce
the example responses (which were recorded from the JavaScript implementations); Node's contract test
(backend/test/aiServiceContract.test.js) reads the same files and checks the same examples against its own validator."""

from __future__ import annotations

import json
from typing import Any

import jsonschema
import pytest
from tests.service.conftest import CONTRACTS, load_schema

from ai_service.capabilities.match import diff_skills

EXAMPLE_FILES = sorted((CONTRACTS / "examples").glob("*.json"))
ERR = load_schema("error.schema.json")


def _all_cases() -> list[tuple[str, dict[str, Any], dict[str, Any]]]:
    out = []
    for f in EXAMPLE_FILES:
        doc = json.loads(f.read_text(encoding="utf8"))
        path = "/" + doc["endpoint"].split(" /", 1)[1]
        for c in doc["cases"]:
            out.append((f"{f.stem}: {c['name']}", {"path": path, **doc, **c}, c))
    return out


def _all_invalid() -> list[tuple[str, dict[str, Any]]]:
    out = []
    for f in EXAMPLE_FILES:
        doc = json.loads(f.read_text(encoding="utf8"))
        path = "/" + doc["endpoint"].split(" /", 1)[1]
        for c in doc["invalidRequests"]:
            out.append((f"{f.stem}: {c['name']}", {"path": path, "requestSchema": doc["requestSchema"], "request": c["request"]}))
    return out


def test_every_endpoint_has_an_example_file():
    assert {f.stem for f in EXAMPLE_FILES} == {
        "match.skills",
        "match.scoreJobs",
        "retrieval.hybrid",
        "embed.texts",
        "llm.complete",
        "resume.structure",
        "coach.complete",
        "agent.run",
    }


@pytest.mark.parametrize("name,ctx,case", _all_cases(), ids=lambda v: v if isinstance(v, str) else "")
def test_examples_conform_and_the_service_reproduces_them(name, ctx, case, post):
    jsonschema.validate(case["request"], load_schema(ctx["requestSchema"]))
    jsonschema.validate(case["response"], load_schema(ctx["responseSchema"]))
    if "reproducedBy" in ctx:  # a provider-backed endpoint: scripted traces in tests/parity prove the behaviour, the shape is proved here
        return
    r = post(ctx["path"], case["request"])
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    jsonschema.validate(r.get_json(), load_schema(ctx["responseSchema"]))
    _same(r.get_json(), case["response"])


def _same(actual: Any, expected: Any) -> None:
    """Exact for everything except floating-point scores (BM25 and fusion use log; relative tolerance 1e-9)."""
    if isinstance(expected, float) and not isinstance(expected, bool):
        assert actual == pytest.approx(expected, rel=1e-9, abs=1e-15)
    elif isinstance(expected, dict):
        assert set(actual) == set(expected)
        for k in expected:
            _same(actual[k], expected[k])
    elif isinstance(expected, list):
        assert len(actual) == len(expected)
        for a, e in zip(actual, expected, strict=True):
            _same(a, e)
    else:
        assert actual == expected


@pytest.mark.parametrize("name,ctx", _all_invalid(), ids=lambda v: v if isinstance(v, str) else "")
def test_invalid_examples_fail_the_schema_and_the_service_agrees(name, ctx, post):
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(ctx["request"], load_schema(ctx["requestSchema"]))
    r = post(ctx["path"], ctx["request"])
    assert r.status_code == 422
    jsonschema.validate(r.get_json(), ERR)


def test_error_bodies_conform_to_the_error_schema(client, post):
    jsonschema.validate(client.post("/v1/match/skills", json={}).get_json(), ERR)  # 401
    jsonschema.validate(post("/v1/nope", {}).get_json(), ERR)  # 404
    jsonschema.validate(post("/v1/match/skills", raw=b"x" * 50_000).get_json(), ERR)  # 413


def test_pydantic_models_and_schema_files_agree_on_the_limits():
    from ai_service.service import models

    skills = load_schema("match.skills.request.schema.json")["properties"]
    assert skills["resumeSkills"]["maxItems"] == models.MAX_SKILLS
    assert skills["jobSkills"]["items"]["maxLength"] == 100
    jobs = load_schema("match.scoreJobs.request.schema.json")["properties"]
    assert jobs["jobs"]["maxItems"] == models.MAX_JOBS
    assert jobs["jobs"]["items"]["properties"]["vectors"]["maxItems"] == models.MAX_CHUNKS
    assert jobs["resumeVectors"]["maxItems"] == models.MAX_CHUNKS * 4
    assert jobs["jobs"]["items"]["properties"]["vectors"]["items"]["maxItems"] == models.MAX_DIM
    assert load_schema("retrieval.hybrid.request.schema.json")["properties"]["chunks"]["maxItems"] == models.MAX_DOCS


def test_diff_skills_edge_cases():
    assert diff_skills(["C++", "c#"], ["C", "C#", "c++"]) == (["C", "C#", "c++"], [])
    assert diff_skills(["Ünï"], ["n"]) == (["n"], [])
    assert diff_skills(["é"], ["e"]) == ([], ["e"])
    assert diff_skills(["!!!"], ["???"]) == (["???"], [])

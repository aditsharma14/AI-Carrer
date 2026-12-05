"""The schema files in contracts/ are the single source of truth. The service must accept every valid example and
produce the example responses; Node's own contract test (backend/test/aiServiceContract.test.js) reads the same files."""

from __future__ import annotations

import json

import jsonschema
import pytest
from tests.service.conftest import CONTRACTS, load_schema

from ai_service.capabilities.match import diff_skills

DOC = json.loads((CONTRACTS / "examples" / "match.skills.json").read_text(encoding="utf8"))
REQ = load_schema(DOC["requestSchema"])
RES = load_schema(DOC["responseSchema"])
ERR = load_schema("error.schema.json")


@pytest.mark.parametrize("case", DOC["cases"], ids=lambda c: c["name"])
def test_examples_conform_and_the_service_reproduces_them(case, post):
    jsonschema.validate(case["request"], REQ)
    jsonschema.validate(case["response"], RES)
    r = post("/v1/match/skills", case["request"])
    assert r.status_code == 200
    assert r.get_json() == case["response"]
    jsonschema.validate(r.get_json(), RES)


@pytest.mark.parametrize("case", DOC["invalidRequests"], ids=lambda c: c["name"])
def test_invalid_examples_fail_the_schema_and_the_service_agrees(case, post):
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(case["request"], REQ)
    r = post("/v1/match/skills", case["request"])
    assert r.status_code == 422
    jsonschema.validate(r.get_json(), ERR)


def test_error_bodies_conform_to_the_error_schema(client, post):
    jsonschema.validate(client.post("/v1/match/skills", json={}).get_json(), ERR)  # 401
    jsonschema.validate(post("/v1/nope", {}).get_json(), ERR)  # 404
    jsonschema.validate(post("/v1/match/skills", raw=b"x" * 50_000).get_json(), ERR)  # 413


def test_pydantic_models_and_schema_files_agree_on_the_limits():
    from ai_service.service.models import MAX_SKILLS

    assert REQ["properties"]["resumeSkills"]["maxItems"] == MAX_SKILLS
    assert REQ["properties"]["jobSkills"]["items"]["maxLength"] == 100


def test_diff_skills_edge_cases():
    assert diff_skills(["C++", "c#"], ["C", "C#", "c++"]) == (["C", "C#", "c++"], [])  # punctuation is dropped, as in the JS
    assert diff_skills(["Ünï"], ["n"]) == (["n"], [])  # non-ASCII letters are dropped, so "Ünï" normalises to "n", as in the JS
    assert diff_skills(["é"], ["e"]) == ([], ["e"])
    assert diff_skills(["!!!"], ["???"]) == (["???"], [])  # both normalise to "": the JS treats that as a match too

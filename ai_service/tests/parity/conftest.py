"""Parity tests: the Python ports against GOLDEN outputs recorded from the production JavaScript (backend/scripts/record-goldens.js).

Tolerances (docs/adr/0013): exact equality for everything deterministic and integer (tokens, chunks, ranks, orders,
rounded scores, skills diffs); for floating-point scores a relative tolerance of 1e-9, because `log` and `exp` come from
different math libraries (the JavaScript engine's and the platform C library) and may differ in the last bits. Where only
+ - * / and sqrt are involved (cosine, stub vectors) the doubles are compared exactly.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from ai_service.lab.data import EVAL_DATA, data_version

GOLDENS = Path(__file__).resolve().parents[1] / "goldens"
REL = 1e-9


def golden(name: str) -> dict[str, Any]:
    doc: dict[str, Any] = json.loads((GOLDENS / f"{name}.golden.json").read_text(encoding="utf8"))
    assert (
        doc["dataVersion"] == data_version()
    ), f"{name}: goldens were recorded from different evaluation data; run node scripts/record-goldens.js"
    return doc


def approx(x: float) -> Any:
    return pytest.approx(x, rel=REL, abs=1e-15)


@pytest.fixture(scope="session")
def dataset() -> dict[str, Any]:
    def read(name: str) -> Any:
        return json.loads((EVAL_DATA / f"{name}.json").read_text(encoding="utf8"))

    return {"resumes": read("resumes"), "jobs": read("jobs"), "relevance": read("relevance")}

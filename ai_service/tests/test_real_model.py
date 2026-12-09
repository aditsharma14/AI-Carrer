"""Real-model slot (task 5). Runs ONLY with `pytest -m real` AND a key in the environment; skips cleanly otherwise.

Reads GROQ_API_KEY or HF_TOKEN from the environment (never from a file in the repo), parses the first resumes of the
synthetic dataset through the production structure_resume, and writes a dated JSON to ai_service/out/real/.
"""

from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path

import httpx
import pytest

from ai_service.capabilities.llm.chain import LlmChain
from ai_service.capabilities.llm.config import LlmSettings
from ai_service.capabilities.resume import structure_resume

pytestmark = pytest.mark.real
REPO = Path(__file__).resolve().parents[2]
N = int(os.environ.get("REAL_EVAL_N", "10"))


def _provider() -> str | None:
    if os.environ.get("GROQ_API_KEY"):
        return "groq"
    if os.environ.get("HF_TOKEN"):
        return "huggingface"
    return None


def test_real_parse_recall() -> None:
    name = _provider()
    if name is None:
        pytest.skip("no GROQ_API_KEY or HF_TOKEN in the environment: real-model slot not executed")
    env = {**os.environ, "AI_PROVIDER": name}
    chain = LlmChain(LlmSettings.from_env(env), httpx.Client())
    resumes = json.loads((REPO / "backend/eval/data/resumes.json").read_text("utf8"))[:N]
    found = gold = 0
    for r in resumes:
        out = structure_resume(chain, r["text"], [name])
        got = {s.lower() for s in ((out.structured_data or {}).get("skills") or [])}
        want = set(r["gold"]["skills"])
        found += len(got & want)
        gold += len(want)
    result = {"date": dt.date.today().isoformat(), "provider": name, "resumes": len(resumes), "skillRecall": found / gold if gold else None}
    out_dir = REPO / "ai_service/out/real"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / f"parse-{result['date']}-{name}.json").write_text(json.dumps(result, indent=2), "utf8")
    assert gold > 0

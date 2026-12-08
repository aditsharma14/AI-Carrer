"""Scoring for the lab, in Python only: the same arithmetic the product uses, on the `ai_service` package.

`score_pairs` takes pairs shaped like `data.labeled_pairs()` and returns {pair id: {"semantic": int, "pairwise": int}}:
  semantic   what a seeker sees (chunk vectors, `semantic_score`)
  pairwise   what a recruiter's ranking uses (the job description's vector against the MASKED whole resume's, `pairwise_score`)
`mask` turns the protected-attribute masking on or off for the call (None keeps the environment's setting, ON by default).

It replaces the old subprocess bridge to backend/scripts/score-cli.js. That the two agree is proven by a golden recorded from
the JavaScript (tests/goldens/pair_scores.golden.json, tools/record_pair_golden.py), compared in tests/test_scoring.py.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from ai_service.capabilities.chunking import chunk_job, chunk_resume_version
from ai_service.capabilities.embeddings import Embedder, make_embedder
from ai_service.capabilities.masking import mask_resume_text
from ai_service.capabilities.match import pairwise_score, semantic_score

BATCH = 32


@contextmanager
def masking(enabled: bool | None) -> Iterator[None]:
    """Set MASK_PROTECTED_ATTRIBUTES for the block (the masker reads it on every call); None leaves it alone."""
    if enabled is None:
        yield
        return
    old = os.environ.get("MASK_PROTECTED_ATTRIBUTES")
    os.environ["MASK_PROTECTED_ATTRIBUTES"] = "true" if enabled else "false"
    try:
        yield
    finally:
        if old is None:
            os.environ.pop("MASK_PROTECTED_ATTRIBUTES", None)
        else:
            os.environ["MASK_PROTECTED_ATTRIBUTES"] = old


def _embed_all(embedder: Embedder, texts: Sequence[str], input_type: str) -> list[list[float]]:
    out: list[list[float]] = []
    for i in range(0, len(texts), BATCH):
        out.extend(embedder.embed_many(list(texts[i : i + BATCH]), input_type))
    return out


def score_pairs(pairs: Sequence[dict[str, Any]], embedder: Embedder | None = None, mask: bool | None = None) -> dict[str, dict[str, int]]:
    """Each distinct resume and job is embedded once, however many pairs mention it."""
    embedder = embedder or make_embedder("stub")
    with masking(mask):
        resumes: dict[str, dict[str, Any]] = {}
        jobs: dict[str, dict[str, Any]] = {}
        for p in pairs:
            rk = p.get("resumeId") or p["resume"]
            jk = p.get("jobId") or json.dumps(p["job"], sort_keys=True)
            if rk not in resumes:
                resumes[rk] = {"text": p["resume"], "chunks": chunk_resume_version({"rawText": p["resume"]})}
            if jk not in jobs:
                job = p["job"]
                jobs[jk] = {
                    "job": job,
                    "chunks": chunk_job(
                        {
                            "title": job["title"],
                            "description": job.get("description"),
                            "requirements": {"skills": job.get("requiredSkills") or []},
                        }
                    ),
                }
        resume_list, job_list = list(resumes.values()), list(jobs.values())
        chunk_vectors = _embed_all(embedder, [c["text"] for r in resume_list for c in r["chunks"]], "document")
        job_chunk_vectors = _embed_all(embedder, [c["text"] for j in job_list for c in j["chunks"]], "document")
        whole_resume = _embed_all(embedder, [str(mask_resume_text(r["text"])) for r in resume_list], "document")
        whole_job = _embed_all(embedder, [j["job"].get("description") or j["job"]["title"] for j in job_list], "query")
        at = 0
        for i, r in enumerate(resume_list):
            r["vectors"] = chunk_vectors[at : at + len(r["chunks"])]
            at += len(r["chunks"])
            r["whole"] = whole_resume[i]
        at = 0
        for i, j in enumerate(job_list):
            j["vectors"] = job_chunk_vectors[at : at + len(j["chunks"])]
            at += len(j["chunks"])
            j["whole"] = whole_job[i]
        out = {}
        for p in pairs:
            r = resumes[p.get("resumeId") or p["resume"]]
            j = jobs[p.get("jobId") or json.dumps(p["job"], sort_keys=True)]
            out[p["id"]] = {"semantic": semantic_score(j["vectors"], r["vectors"]), "pairwise": pairwise_score(j["whole"], r["whole"])}
        return out


def save_scores(scores: dict[str, Any], path: str | Path, provider: str, model: str) -> None:
    Path(path).write_text(json.dumps({"provider": provider, "model": model, "scores": scores}, indent=0) + "\n", encoding="utf8")


def load_scores(path: str | Path) -> tuple[dict[str, Any], str, str]:
    """Scores saved by an earlier run (the Ollama files were made by the JavaScript bridge, before this module existed)."""
    doc = json.loads(Path(path).read_text(encoding="utf8"))
    return doc["scores"], doc["provider"], doc["model"]

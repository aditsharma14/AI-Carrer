"""Loading the synthetic evaluation data and result files. Nothing here reads real personal data."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
LAB = REPO / "ai-lab"
EVAL_DATA = REPO / "backend" / "eval" / "data"
EVAL_RESULTS = REPO / "backend" / "eval" / "results"
RELEVANT_GRADE = 2  # grade >= 2 counts as a real fit, as everywhere else in the project


def _read(name):
    return json.loads((EVAL_DATA / f"{name}.json").read_text(encoding="utf8"))


def load_dataset():
    """The labeled data: resumes, jobs, and relevance grades {job_id: {resume_id: 0..3}}."""
    return {"resumes": _read("resumes"), "jobs": _read("jobs"), "relevance": _read("relevance")}


def data_version():
    """A short hash of the labeled data, recorded in every artifact derived from it."""
    digest = hashlib.sha256()
    for name in ("resumes", "jobs", "relevance"):
        digest.update((EVAL_DATA / f"{name}.json").read_bytes())
    return digest.hexdigest()[:12]


def labeled_pairs(dataset=None):
    """Every (job, resume) pair as a record with its relevance grade and a binary label."""
    dataset = dataset or load_dataset()
    resumes = {r["id"]: r for r in dataset["resumes"]}
    pairs = []
    for job in dataset["jobs"]:
        for resume_id, grade in dataset["relevance"][job["id"]].items():
            pairs.append(
                {
                    "id": f"{job['id']}:{resume_id}",
                    "job_id": job["id"],
                    "resume_id": resume_id,
                    "grade": grade,
                    "label": int(grade >= RELEVANT_GRADE),
                    "resume": resumes[resume_id]["text"],
                    "job": {"title": job["title"], "description": job["description"], "requiredSkills": job["requiredSkills"]},
                }
            )
    return pairs


def load_result(path):
    return json.loads(Path(path).read_text(encoding="utf8"))


def latest_retrieval_result(real_embeddings=True):
    """The newest committed eval result that has a retrieval section.

    With real_embeddings (default) only runs whose embedding provider was not the stub count, because
    the stub's vectors carry no meaning and its embedding rows are not evidence about anything.
    """
    best = None
    for path in sorted(EVAL_RESULTS.glob("*.json")):
        result = load_result(path)
        if "retrieval" not in result:
            continue
        if real_embeddings and result["meta"].get("embedding") == "stub":
            continue
        best = path, result
    if best is None:
        raise FileNotFoundError("no retrieval result with real embeddings in backend/eval/results")
    return best

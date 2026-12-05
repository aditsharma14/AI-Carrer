"""Measure what the Node <-> Python boundary costs, instead of assuming it. Writes docs/measurements/boundary-<date>.json.

  python tools/measure_boundary.py [--ollama] [--out PATH]

Part A, vectors in (what Node sends today behind AI_SERVICE_MATCH): request and response bytes and round-trip latency of
POST /v1/match/score-jobs for a page of N jobs, by embedding dimension. Real vectors from the synthetic eval data.
Part B, text in (POST /v1/embed): request and response bytes and latency for batches of texts, stub and ONNX backends,
cold (first call, model load) and warm, next to Ollama's nomic-embed-text for the same texts when --ollama is given.
Latency is wall clock over a real local HTTP connection (gunicorn is not used on Windows: a threaded werkzeug server), median
and p95 of repeated calls; it is the cost of the boundary on one machine, not a production figure.
"""

from __future__ import annotations

import argparse
import json
import logging
import statistics
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
from werkzeug.serving import make_server

from ai_service.capabilities.chunking import chunk_job, chunk_text
from ai_service.lab.data import EVAL_DATA, REPO
from ai_service.service import auth
from ai_service.service.app import create_app
from ai_service.service.config import Settings

SECRET = "measure-secret"
REPEATS = 15


def _stats(samples: list[float]) -> dict[str, float]:
    ordered = sorted(samples)
    return {
        "median_ms": round(statistics.median(ordered), 2),
        "p95_ms": round(ordered[min(len(ordered) - 1, int(0.95 * len(ordered)))], 2),
        "n": len(ordered),
    }


class Server:
    def __init__(self, backend: str) -> None:
        self.app = create_app(Settings(secret=SECRET, embedding_backend=backend, max_body_bytes=20_000_000, log_level="CRITICAL"))
        self.http = make_server("127.0.0.1", 0, self.app, threaded=True)
        self.url = f"http://127.0.0.1:{self.http.server_port}"
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.client = httpx.Client(base_url=self.url, timeout=120)

    def post(self, path: str, payload: Any) -> tuple[int, int, float, Any]:
        body = json.dumps(payload).encode()
        started = time.perf_counter()
        r = self.client.post(
            path, content=body, headers={"Content-Type": "application/json", auth.HEADER: auth.sign(SECRET, "POST", path, body)}
        )
        elapsed = (time.perf_counter() - started) * 1000
        r.raise_for_status()
        return len(body), len(r.content), elapsed, r.json()

    def close(self) -> None:
        self.http.shutdown()


def _dataset() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    read = lambda n: json.loads((EVAL_DATA / f"{n}.json").read_text(encoding="utf8"))  # noqa: E731
    return read("resumes"), read("jobs")


def part_a(backends: dict[str, Any]) -> list[dict[str, Any]]:
    resumes, jobs = _dataset()
    rows = []
    for name, embed in backends.items():
        resume = resumes[0]
        resume_vectors = embed([c["text"] for c in chunk_text(resume["text"])])
        job_vectors = {
            j["id"]: embed(
                [
                    c["text"]
                    for c in chunk_job(
                        {"title": j["title"], "description": j["description"], "requirements": {"skills": j["requiredSkills"]}}
                    )
                ]
            )
            for j in jobs
        }
        srv = Server("stub")
        try:
            for page in (5, 14):  # the eval set has 14 jobs; a feed page is 20, so 14 is the largest real page here
                payload = {
                    "resumeSkills": resume["gold"]["skills"],
                    "resumeText": "",
                    "resumeVectors": resume_vectors,
                    "jobs": [
                        {
                            "id": j["id"],
                            "title": j["title"],
                            "description": j["description"],
                            "skills": j["requiredSkills"],
                            "vectors": job_vectors[j["id"]],
                        }
                        for j in jobs[:page]
                    ],
                }
                samples, req_b, res_b = [], 0, 0
                for _ in range(REPEATS):
                    req_b, res_b, ms, _body = srv.post("/v1/match/score-jobs", payload)
                    samples.append(ms)
                rows.append(
                    {
                        "part": "A vectors in",
                        "vectors_from": name,
                        "dimensions": len(resume_vectors[0]),
                        "jobs": page,
                        "request_bytes": req_b,
                        "response_bytes": res_b,
                        **_stats(samples),
                    }
                )
        finally:
            srv.close()
    return rows


def part_b(ollama: bool) -> list[dict[str, Any]]:
    resumes, jobs = _dataset()
    texts = [c["text"] for r in resumes[:20] for c in chunk_text(r["text"])][:32]
    rows = []
    for backend in ("stub", "onnx"):
        srv = Server(backend)
        try:
            payload = {"texts": texts, "inputType": "document"}
            cold_req, cold_res, cold_ms, _ = srv.post("/v1/embed", payload)
            samples = [srv.post("/v1/embed", payload)[2] for _ in range(REPEATS if backend == "stub" else 5)]
            rows.append(
                {
                    "part": "B text in",
                    "backend": backend,
                    "texts": len(texts),
                    "request_bytes": cold_req,
                    "response_bytes": cold_res,
                    "cold_first_call_ms": round(cold_ms, 1),
                    **_stats(samples),
                }
            )
        finally:
            srv.close()
    if ollama:
        samples = []
        sizes = (0, 0)
        with httpx.Client(timeout=120) as c:
            for _ in range(5):
                body = json.dumps({"model": "nomic-embed-text", "input": texts}).encode()
                started = time.perf_counter()
                r = c.post("http://localhost:11434/api/embed", content=body)
                samples.append((time.perf_counter() - started) * 1000)
                sizes = (len(body), len(r.content))
        rows.append(
            {
                "part": "B text in",
                "backend": "ollama nomic-embed-text (direct, for context)",
                "texts": len(texts),
                "request_bytes": sizes[0],
                "response_bytes": sizes[1],
                **_stats(samples),
            }
        )
    return rows


def main() -> None:
    logging.getLogger("werkzeug").setLevel(logging.ERROR)
    ap = argparse.ArgumentParser()
    ap.add_argument("--ollama", action="store_true")
    ap.add_argument("--out", default=str(REPO / "docs" / "measurements" / "boundary-2026-12-05.json"))
    args = ap.parse_args()

    from ai_service.capabilities.embeddings import make_embedder

    backends: dict[str, Callable[..., list[list[float]]]] = {
        "stub (64-d)": make_embedder("stub").embed_many,
        "onnx all-MiniLM-L6-v2 (384-d)": make_embedder("onnx").embed_many,
    }
    if args.ollama:

        def nomic(texts: list[str]) -> list[list[float]]:
            r = httpx.post("http://localhost:11434/api/embed", json={"model": "nomic-embed-text", "input": texts}, timeout=120)
            out: list[list[float]] = r.json()["embeddings"]
            return out

        backends["ollama nomic-embed-text (768-d)"] = nomic
    result = {
        "note": "One machine, loopback HTTP, threaded werkzeug server. Costs of the boundary, not production numbers.",
        "rows": part_a(backends) + part_b(args.ollama),
    }
    Path(args.out).write_text(json.dumps(result, indent=1) + "\n", encoding="utf8")
    for row in result["rows"]:
        print(json.dumps(row))


if __name__ == "__main__":
    main()

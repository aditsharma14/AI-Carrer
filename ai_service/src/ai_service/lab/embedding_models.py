"""Comparing embedding models on the committed retrieval measurements, with intervals and a rule for when "better" may be said.

Two runs exist, made by different implementations of the same evaluation on the same 28 queries:
  onnx    all-MiniLM-L6-v2 (384-d), the Python evaluation, docs/measurements/python-retrieval-onnx-*.json
  ollama  nomic-embed-text (768-d), the earlier JavaScript evaluation, docs/measurements/retrieval-*-ollama-*.json
They are reported SEPARATELY (each with its own interval), then compared query by query. The lexical methods do not use the
embedder, so they must agree between the two files; `lexical_agreement` checks it, which is what makes the two runs comparable.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .data import MEASUREMENTS, load_result
from .stats import bootstrap_ci, compare_paired, holm_adjust

METRICS = ["ndcg10", "recall10", "mrr"]
EMBEDDING_METHODS = ["embeddings", "hybrid"]
LEXICAL_METHODS = ["keyword", "tfidf", "bm25"]


def _per_query(doc: dict[str, Any]) -> list[dict[str, Any]]:
    return doc["retrieval"]["perQuery"] if "retrieval" in doc else doc["perQuery"]


def load_runs() -> dict[str, dict[str, Any]]:
    """{'onnx': {...}, 'ollama': {...}}: the newest committed run of each, with its meta and per-query rows sorted by query id."""
    found: dict[str, dict[str, Any]] = {}
    patterns = {"onnx": "python-retrieval-onnx-*.json", "ollama": "retrieval-*-ollama-*.json"}
    for label, pattern in patterns.items():
        files = sorted(MEASUREMENTS.glob(pattern))
        if not files:
            raise FileNotFoundError(f"no committed {label} retrieval measurement ({pattern}) in docs/measurements")
        doc = load_result(files[-1])
        found[label] = {
            "file": files[-1].name,
            "meta": doc["meta"],
            "per_query": sorted(_per_query(doc), key=lambda q: q["id"]),
        }
    return found


def lexical_agreement(runs: dict[str, dict[str, Any]], tolerance: float = 1e-9) -> dict[str, Any]:
    """Same queries, same labels and the same lexical scores in both files, or the two runs are not comparable."""
    a, b = (runs["onnx"]["per_query"], runs["ollama"]["per_query"])
    same_queries = [q["id"] for q in a] == [q["id"] for q in b] and [q["jobId"] for q in a] == [q["jobId"] for q in b]
    worst = 0.0
    for qa, qb in zip(a, b, strict=False):
        for method in LEXICAL_METHODS:
            for metric in METRICS:
                worst = max(worst, abs(qa["methods"][method][metric] - qb["methods"][method][metric]))
    return {
        "queries": len(a),
        "same_queries": same_queries,
        "largest_lexical_difference": worst,
        "agree": same_queries and worst <= tolerance,
    }


def per_model_table(run: dict[str, Any], n_boot: int) -> list[dict[str, Any]]:
    """Mean and 95% cluster-bootstrap interval (whole jobs resampled) of each metric for the embedding-dependent methods."""
    rows = run["per_query"]
    jobs = np.array([q["jobId"] for q in rows])
    out = []
    for method in EMBEDDING_METHODS:
        for metric in METRICS:
            est, low, high = bootstrap_ci([q["methods"][method][metric] for q in rows], groups=jobs, n_boot=n_boot)
            out.append({"method": method, "metric": metric, "mean": est, "ci_low": low, "ci_high": high})
    return out


def verdict(row: dict[str, Any]) -> str:
    """'higher' may be said only when the interval for the paired difference excludes zero AND the Holm-adjusted p is under 0.05."""
    excludes_zero = row["ci_low"] > 0 or row["ci_high"] < 0
    if excludes_zero and row["p_holm"] < 0.05:
        return "onnx higher" if row["diff"] > 0 else "ollama higher"
    if excludes_zero:
        return "interval excludes zero but not after Holm correction: not claimed"
    return "no difference distinguishable from noise"


def compare_models(runs: dict[str, dict[str, Any]], n_boot: int, n_perm: int) -> list[dict[str, Any]]:
    """onnx minus ollama, query by query (paired), for each embedding-dependent method and metric, Holm-adjusted over all of them."""
    a, b = runs["onnx"]["per_query"], runs["ollama"]["per_query"]
    jobs = np.array([q["jobId"] for q in a])
    rows = []
    for method in EMBEDDING_METHODS:
        for metric in METRICS:
            c = compare_paired(
                [q["methods"][method][metric] for q in a],
                [q["methods"][method][metric] for q in b],
                groups=jobs,
                n_boot=n_boot,
                n_perm=n_perm,
            )
            rows.append({"method": method, "metric": metric, **c})
    for row, adjusted in zip(rows, holm_adjust([r["p"] for r in rows]), strict=True):
        row["p_holm"] = adjusted
        row["verdict"] = verdict(row)
    return rows

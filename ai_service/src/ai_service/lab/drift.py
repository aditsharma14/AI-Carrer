"""Embedding drift: the same inputs embedded by an old and a new model (task 6).

Two views, because vectors from different models live in different spaces:
  - direct cosine shift per input, only when both models give the same dimension (an upgrade of one model's version);
  - structure shift, always: the Spearman correlation between the old and the new pairwise-similarity matrices
    (do the two models agree on which inputs are alike?). 1.0 means the same neighbourhood structure.
Run: python -m ai_service.lab.drift old.json new.json   (each file: {"texts": [...], "vectors": [[...], ...]})
"""

from __future__ import annotations

import json
import sys
from typing import Any

import numpy as np


def _unit(m: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(m, axis=1, keepdims=True)
    return m / np.where(n == 0, 1, n)


def _ranks(x: np.ndarray) -> np.ndarray:
    order = x.argsort()
    r = np.empty(len(x))
    r[order] = np.arange(len(x))
    return r


def drift_report(old: list[list[float]], new: list[list[float]]) -> dict[str, Any]:
    a, b = _unit(np.asarray(old, dtype=float)), _unit(np.asarray(new, dtype=float))
    if len(a) != len(b):
        raise ValueError("old and new must embed the same inputs")
    out: dict[str, Any] = {"inputs": len(a), "dim_old": a.shape[1], "dim_new": b.shape[1]}
    if a.shape[1] == b.shape[1]:
        cos = (a * b).sum(axis=1)
        out["cosine_shift"] = {"mean": float(cos.mean()), "min": float(cos.min()), "p05": float(np.percentile(cos, 5))}
    else:
        out["cosine_shift"] = None  # different dimensions: not comparable directly
    iu = np.triu_indices(len(a), 1)
    sa, sb = (a @ a.T)[iu], (b @ b.T)[iu]
    ra, rb = _ranks(sa), _ranks(sb)
    out["structure_spearman"] = float(np.corrcoef(ra, rb)[0, 1]) if len(sa) > 1 else None
    return out


def main(argv: list[str] | None = None) -> None:
    old_path, new_path = (argv or sys.argv[1:])[:2]
    with open(old_path, encoding="utf8") as f:
        o = json.load(f)
    with open(new_path, encoding="utf8") as f:
        n = json.load(f)
    if o["texts"] != n["texts"]:
        raise SystemExit("the two files must embed the same texts in the same order")
    print(json.dumps(drift_report(o["vectors"], n["vectors"]), indent=2))


if __name__ == "__main__":
    main()

"""Offline prompt A/B: per-resume skill counts for two prompt versions, with intervals and a paired test."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np

from .data import REPO
from .stats import compare_paired

SCRIPT = REPO / "backend" / "scripts" / "prompt-ab.js"


def load_ab(path):
    return _with_arm_names(json.loads(Path(path).read_text(encoding="utf8")))


def _with_arm_names(doc):
    doc["arms"] = dict(doc["arms"])
    return {**doc, "arm_names": list(doc["arms"])}


def run_ab(limit=None, timeout=3000):
    """Run backend/scripts/prompt-ab.js with the environment's provider (stub unless configured)."""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "ab.json"
        cmd = ["node", str(SCRIPT), "--out", str(out)] + (["--limit", str(limit)] if limit else [])
        done = subprocess.run(
            cmd,
            cwd=REPO / "backend",
            env=os.environ.copy(),
            capture_output=True,
            text=True,
            encoding="utf8",
            errors="replace",
            timeout=timeout,
        )
        if done.returncode != 0:
            raise RuntimeError(f"prompt-ab failed: {done.stderr[-400:]}")
        return load_ab(out)


def f1_from(tp, fp, fn):
    tp, fp, fn = np.asarray(tp, float), np.asarray(fp, float), np.asarray(fn, float)
    precision = np.divide(tp, tp + fp, out=np.zeros_like(tp), where=(tp + fp) > 0)
    recall = np.divide(tp, tp + fn, out=np.zeros_like(tp), where=(tp + fn) > 0)
    return np.divide(2 * precision * recall, precision + recall, out=np.zeros_like(tp), where=(precision + recall) > 0)


def _columns(rows):
    return [np.array([r[k] for r in rows], dtype=float) for k in ("tp", "fp", "fn")]


def arm_table(ab, n_boot=10_000, seed=0):
    """Micro precision, recall and F1 per arm, with a bootstrap interval for F1 over resumes."""
    rng = np.random.default_rng(seed)
    out = []
    for name, rows in ab["arms"].items():
        tp, fp, fn = _columns(rows)
        n = len(rows)
        idx = rng.integers(0, n, size=(n_boot, n))
        f1s = f1_from(tp[idx].sum(1), fp[idx].sum(1), fn[idx].sum(1))
        low, high = np.quantile(f1s, [0.025, 0.975])
        precision = tp.sum() / max(tp.sum() + fp.sum(), 1)
        recall = tp.sum() / max(tp.sum() + fn.sum(), 1)
        traps = sum(r["traps"] for r in rows)
        out.append(
            {
                "arm": name,
                "resumes": n,
                "precision": float(precision),
                "recall": float(recall),
                "f1": float(f1_from(tp.sum(), fp.sum(), fn.sum())),
                "f1_low": float(low),
                "f1_high": float(high),
                "trap_hit_rate": float(sum(r["trapHits"] for r in rows) / traps) if traps else 0.0,
                "parse_errors": int(sum(1 for r in rows if r.get("error"))),
            }
        )
    return out


def compare_arms(ab, n_boot=10_000, n_perm=20_000, seed=0):
    """Second arm minus first, on per-resume F1, paired by resume."""
    names = list(ab["arms"])
    a, b = names[0], names[1]
    fa = f1_from(*_columns(ab["arms"][a]))
    fb = f1_from(*_columns(ab["arms"][b]))
    result = compare_paired(fb, fa, n_boot=n_boot, n_perm=n_perm, seed=seed)
    return {
        "a": a,
        "b": b,
        "diff": result["diff"],
        "ci_low": result["ci_low"],
        "ci_high": result["ci_high"],
        "p": result["p"],
        "effect_size": result["effect_size"],
        "n": result["n"],
        "identical": bool(np.array_equal(fa, fb)),
    }

"""Score calibration: turn the match score into the probability that the resume is a real fit.

Two calibrators are fitted and compared by cross-validated Brier score (expected calibration error
breaks a tie):
  platt     p = 1 / (1 + exp(-(a * score + b))), a logistic curve over the raw 0-100 score
  isotonic  the best non-decreasing step function, applied with linear interpolation
Cross-validation holds out whole JOBS, because the pairs of one job share a job text and a
calibrator that has seen a job's other pairs is not tested honestly.
"""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold

from .metrics import brier_score, expected_calibration_error

SCHEMA_VERSION = 1
METHODS = ("platt", "isotonic")
KINDS = ("semantic", "pairwise")
TIE = 0.001  # Brier scores closer than this are a tie; ECE decides


def fit_platt(scores, y):
    scores = np.asarray(scores, dtype=float)
    model = LogisticRegression(C=1e6, max_iter=1000)  # effectively unpenalised
    model.fit((scores / 100.0).reshape(-1, 1), np.asarray(y))
    # fitted on score / 100 for conditioning; stated for the raw 0-100 score
    return {"a": float(model.coef_[0][0] / 100.0), "b": float(model.intercept_[0])}


def platt_predict(params, scores):
    z = params["a"] * np.asarray(scores, dtype=float) + params["b"]
    return 1.0 / (1.0 + np.exp(-z))


def fit_isotonic(scores, y):
    model = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip")
    model.fit(np.asarray(scores, dtype=float), np.asarray(y, dtype=float))
    return {"x": [float(v) for v in model.X_thresholds_], "y": [float(v) for v in model.y_thresholds_]}


def isotonic_predict(params, scores):
    return np.interp(np.asarray(scores, dtype=float), params["x"], params["y"])


FIT = {"platt": fit_platt, "isotonic": fit_isotonic}
PREDICT = {"platt": platt_predict, "isotonic": isotonic_predict}


def cross_validate(method, scores, y, groups, n_splits=5):
    """Out-of-fold predictions with whole groups held out; returns the pooled Brier and ECE."""
    scores = np.asarray(scores, dtype=float)
    y = np.asarray(y)
    out = np.zeros(len(y))
    fold_brier = []
    for train, test in GroupKFold(n_splits=n_splits).split(scores, y, groups):
        params = FIT[method](scores[train], y[train])
        out[test] = PREDICT[method](params, scores[test])
        fold_brier.append(brier_score(y[test], out[test]))
    return {
        "brier": brier_score(y, out),
        "brier_fold_std": float(np.std(fold_brier, ddof=1)),
        "ece": expected_calibration_error(y, out),
        "oof": out,
    }


def choose_method(results):
    """Lowest cross-validated Brier; within TIE of the best, the lower ECE."""
    best = min(r["brier"] for r in results.values())
    close = [m for m, r in results.items() if r["brier"] - best <= TIE]
    return min(close, key=lambda m: results[m]["ece"])


def calibrate_kind(scores, y, groups, n_splits=5):
    """Compare both methods for one kind of score, fit the winner on all data, and describe it."""
    scores = np.asarray(scores, dtype=float)
    y = np.asarray(y)
    cv = {m: cross_validate(m, scores, y, groups, n_splits) for m in METHODS}
    method = choose_method(cv)
    params = FIT[method](scores, y)
    raw = scores / 100.0
    return {
        "method": method,
        "params": params,
        "metrics": {
            "n": int(len(y)),
            "positives": int(y.sum()),
            "cvBrier": cv[method]["brier"],
            "cvEce": cv[method]["ece"],
            "rawBrier": brier_score(y, raw),
            "rawEce": expected_calibration_error(y, raw),
            "baseRateBrier": brier_score(y, np.full(len(y), y.mean())),
            "candidates": {m: {"cvBrier": r["brier"], "cvEce": r["ece"]} for m, r in cv.items()},
        },
    }, cv


def validate_calibration(doc):
    """Raises ValueError unless `doc` is a well-formed calibration file (the Node loader checks the same)."""

    def need(cond, message):
        if not cond:
            raise ValueError(message)

    need(isinstance(doc, dict), "calibration must be an object")
    need(doc.get("schemaVersion") == SCHEMA_VERSION, f"schemaVersion must be {SCHEMA_VERSION}")
    for key in ("generatedAt", "dataVersion"):
        need(isinstance(doc.get(key), str) and doc[key], f"{key} must be a non-empty string")
    emb = doc.get("embedding")
    need(isinstance(emb, dict) and emb.get("provider") and emb.get("model"), "embedding needs provider and model")
    models = doc.get("models")
    need(isinstance(models, dict) and models, "models must be a non-empty object")
    for kind, m in models.items():
        need(kind in KINDS, f"unknown score kind {kind!r}")
        need(m.get("method") in METHODS, f"{kind}: unknown method")
        p = m.get("params", {})
        if m["method"] == "platt":
            need(all(isinstance(p.get(k), (int, float)) and math.isfinite(p[k]) for k in ("a", "b")), f"{kind}: platt needs finite a and b")
        else:
            xs, ys = p.get("x"), p.get("y")
            need(
                isinstance(xs, list) and isinstance(ys, list) and len(xs) == len(ys) and len(xs) >= 1,
                f"{kind}: isotonic needs x and y of equal length",
            )
            need(all(b >= a for a, b in zip(xs, xs[1:], strict=False)), f"{kind}: isotonic x must be increasing")
            need(all(b >= a for a, b in zip(ys, ys[1:], strict=False)), f"{kind}: isotonic y must be non-decreasing")
            need(all(0 <= v <= 1 for v in ys), f"{kind}: isotonic y must lie in [0, 1]")
        metrics = m.get("metrics", {})
        need(all(k in metrics for k in ("n", "cvBrier", "cvEce", "rawBrier", "rawEce")), f"{kind}: metrics incomplete")
    return True


def build_document(models, data_version, provider, model, note=""):
    doc = {
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": datetime.now(UTC).strftime("%Y-%m-%d"),
        "dataVersion": data_version,
        "embedding": {"provider": provider, "model": model},
        "label": "relevance grade >= 2 (a real fit)",
        "note": note,
        "models": models,
    }
    validate_calibration(doc)
    return doc


def export_document(doc, path):
    validate_calibration(doc)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf8")
    return path

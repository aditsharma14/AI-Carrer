"""Calibration metrics."""

from __future__ import annotations

import numpy as np


def brier_score(y, p):
    """Mean squared error of predicted probabilities against 0/1 outcomes (lower is better)."""
    y = np.asarray(y, dtype=float)
    p = np.asarray(p, dtype=float)
    return float(np.mean((p - y) ** 2))


def reliability_table(y, p, n_bins=10):
    """Uniform-width bins over [0, 1]: count, mean predicted probability, observed rate per bin."""
    y = np.asarray(y, dtype=float)
    p = np.clip(np.asarray(p, dtype=float), 0.0, 1.0)
    bins = np.minimum((p * n_bins).astype(int), n_bins - 1)
    rows = []
    for b in range(n_bins):
        mask = bins == b
        if mask.any():
            rows.append({"bin": b, "n": int(mask.sum()), "mean_predicted": float(p[mask].mean()), "observed": float(y[mask].mean())})
    return rows


def expected_calibration_error(y, p, n_bins=10):
    """Weighted mean gap between predicted probability and observed rate across bins (lower is better)."""
    rows = reliability_table(y, p, n_bins)
    total = sum(r["n"] for r in rows)
    return float(sum(r["n"] / total * abs(r["mean_predicted"] - r["observed"]) for r in rows))

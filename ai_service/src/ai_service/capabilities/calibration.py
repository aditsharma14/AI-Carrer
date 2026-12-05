"""Applying a fitted score calibration. Port of `calibrateScore`'s arithmetic in backend/src/ai/calibration/calibrate.js.

Node still decides WHETHER a calibration applies (file validity, same embedding provider and model); this applies the
mapping once it has decided. Platt scaling uses `exp`, so results are compared to the JavaScript with a tolerance on
the probability (1e-12); the rounded integer score agrees except when the probability is within that of a .5 boundary.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

from ai_service.capabilities.numeric import js_round


def interpolate(xs: Sequence[float], ys: Sequence[float], x: float) -> float:
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    i = 1
    while xs[i] < x:
        i += 1
    span = xs[i] - xs[i - 1]
    return ys[i] if span == 0 else ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / span


def probability(method: str, params: dict[str, Any], raw: float) -> float:
    if method == "platt":
        z = -(params["a"] * raw + params["b"])
        return 1 / (1 + math.exp(z)) if z < 700 else 0.0  # exp overflows to Infinity in JS (1/(1+Inf) = 0); Python raises
    return interpolate(params["x"], params["y"], raw)


def calibrate_score(raw: float, method: str, params: dict[str, Any]) -> int:
    p = min(1.0, max(0.0, probability(method, params, raw)))
    return js_round(p * 100)

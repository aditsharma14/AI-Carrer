"""Arithmetic that must agree with JavaScript to the last bit where it can, and say so where it cannot.

Parity rules (docs/adr/0013):
- Rounding is `Math.round`: halves go UP (toward +infinity). Python's `round` goes to the even number, so it is never used on a score.
- Sums are accumulated in the same order as the JavaScript loops, in plain doubles, so results are bit-identical
  for + - * / and sqrt. `log` and `exp` come from different libms (V8's port of fdlibm, the platform's C library),
  which may differ in the last digit, so scores that use them are compared with a relative tolerance of 1e-9.
"""

from __future__ import annotations

import math
from collections.abc import Sequence


def js_round(x: float) -> int:
    """`Math.round`: floor(x + 0.5). Exact for the magnitudes used here (scores up to 100)."""
    return math.floor(x + 0.5)


def cosine(a: Sequence[float], b: Sequence[float]) -> float:
    """Cosine similarity over the shorter length, 0 when either vector has zero magnitude (vectorCodec.cosine)."""
    dot = mag_a = mag_b = 0.0
    for i in range(min(len(a), len(b))):
        dot += a[i] * b[i]
        mag_a += a[i] * a[i]
        mag_b += b[i] * b[i]
    denominator = math.sqrt(mag_a) * math.sqrt(mag_b)
    return 0.0 if denominator == 0 else dot / denominator


def cosine_full(a: Sequence[float], b: Sequence[float]) -> float:
    """embeddings.cosineSimilarity: like `cosine` but iterates over `a`'s length (the two agree on equal-length vectors)."""
    dot = mag_a = mag_b = 0.0
    for i in range(len(a)):
        bi = b[i] if i < len(b) else math.nan
        dot += a[i] * bi
        mag_a += a[i] * a[i]
        mag_b += bi * bi
    denominator = math.sqrt(mag_a) * math.sqrt(mag_b)
    return 0.0 if denominator == 0 else dot / denominator


def clamp_percent(similarity: float) -> int:
    return max(0, min(100, js_round(similarity * 100)))

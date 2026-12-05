"""The deterministic stub embedder. Port of `embed` in backend/src/ai/client/providers/stubProvider.js.

Its vectors carry no meaning (a character-code histogram); they exist so the whole pipeline runs with no model. Having it in
Python lets the retrieval evaluation reproduce the committed JavaScript baseline end to end.
"""

from __future__ import annotations

import math

EMBEDDING_DIM = 64


def embed(text: str) -> list[float]:
    vector = [0.0] * EMBEDDING_DIM
    raw = text.encode("utf-16-le", "surrogatepass")  # JavaScript's charCodeAt reads UTF-16 code units
    for i in range(0, len(raw), 2):
        vector[(i // 2) % EMBEDDING_DIM] += raw[i] | (raw[i + 1] << 8)
    squares = 0.0
    for v in vector:
        squares += v * v
    magnitude = math.sqrt(squares) or 1.0
    return [v / magnitude for v in vector]


def embed_many(texts: list[str]) -> list[list[float]]:
    return [embed(t) for t in texts]

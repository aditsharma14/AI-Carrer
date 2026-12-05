"""Reciprocal rank fusion. Port of backend/src/ai/rag/fusion.js."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

RRF_K = 60


@dataclass
class Fused:
    id: str
    score: float
    ranks: list[int | None]


def reciprocal_rank_fusion(rankings: Sequence[Sequence[str]], k: int = RRF_K) -> list[Fused]:
    """score(d) = sum over lists of 1 / (k + rank(d)), rank from 1. Best first, ties broken by id."""
    fused: dict[str, Fused] = {}
    for list_index, ranking in enumerate(rankings):
        for i, doc_id in enumerate(ranking):
            entry = fused.get(doc_id)
            if entry is None:
                entry = Fused(doc_id, 0.0, [None] * len(rankings))
                fused[doc_id] = entry
            entry.score += 1 / (k + i + 1)
            entry.ranks[list_index] = i + 1
    return sorted(fused.values(), key=lambda f: (-f.score, f.id))

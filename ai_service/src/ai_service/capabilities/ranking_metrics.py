"""Ranking metrics. Port of backend/eval/lib/metrics.js (the ranking half)."""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from typing import TypeVar

T = TypeVar("T")
RELEVANT = 2


def dcg(rels: Sequence[int], k: int) -> float:
    total = 0.0
    for i, rel in enumerate(rels[:k]):
        total += (2**rel - 1) / math.log2(i + 2)
    return total


def ndcg(ranked: Sequence[int], k: int) -> float | None:
    ideal = dcg(sorted(ranked, reverse=True), k)
    return None if ideal == 0 else dcg(ranked, k) / ideal


def reciprocal_rank(ranked: Sequence[int], threshold: int = RELEVANT) -> float:
    for i, rel in enumerate(ranked):
        if rel >= threshold:
            return 1 / (i + 1)
    return 0.0


def recall_at(ranked: Sequence[int], k: int) -> float | None:
    total = sum(1 for g in ranked if g >= RELEVANT)
    return None if total == 0 else sum(1 for g in ranked[:k] if g >= RELEVANT) / total


def rank_by(items: Sequence[T], score_of: Callable[[T], float], id_of: Callable[[T], str]) -> list[T]:
    """Best score first; ties broken by id so the order is deterministic."""
    return sorted(items, key=lambda x: (-score_of(x), id_of(x)))


def mean(xs: Sequence[float]) -> float:
    total = 0.0
    for x in xs:
        total += x
    return 0.0 if not xs else total / len(xs)

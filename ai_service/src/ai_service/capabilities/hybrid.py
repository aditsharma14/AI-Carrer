"""Hybrid ranking over candidate chunks: BM25 over the texts, the caller's vector hits, fused by reciprocal rank fusion.

Port of the ranking half of `searchCandidates` (backend/src/modules/retrieval/candidateSearch.service.js). Node filtered
the candidates by tenant BEFORE calling: this only ranks what it is given, and knows no tenant.
"""

from __future__ import annotations

from collections.abc import Sequence

from ai_service.capabilities.fusion import Fused, reciprocal_rank_fusion
from ai_service.capabilities.lexical import Doc, bm25_rank


def owner_of(chunk_id: str) -> str:
    """'<ownerId>:<chunkIndex>' -> ownerId (everything before the LAST colon, as `groupChunks` does)."""
    cut = chunk_id.rfind(":")
    return chunk_id[:cut]


def owner_order(ranked_chunk_ids: Sequence[str]) -> list[str]:
    """Owners ordered by their best chunk: first sight in a best-first list."""
    return list(dict.fromkeys(owner_of(c) for c in ranked_chunk_ids))


def rank_hybrid(query: str, chunks: Sequence[Doc], vector_hit_ids: Sequence[str] | None) -> tuple[list[tuple[str, float]], list[Fused]]:
    """-> (lexical chunk ranking, fused owner ranking). `vector_hit_ids is None` means lexical only (one list is fused)."""
    lexical = bm25_rank(query, chunks)
    rankings = [owner_order([cid for cid, _ in lexical])]
    if vector_hit_ids is not None:
        rankings.append(owner_order(vector_hit_ids))
    return lexical, reciprocal_rank_fusion(rankings)

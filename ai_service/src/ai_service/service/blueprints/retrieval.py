"""Retrieval capability endpoints."""

from __future__ import annotations

from flask import Blueprint, Response, jsonify, request

from ai_service.capabilities.hybrid import rank_hybrid
from ai_service.capabilities.lexical import Doc
from ai_service.service.errors import ApiError
from ai_service.service.models import FusedOwner, HybridRequest, HybridResponse, RankedChunk

bp = Blueprint("retrieval", __name__, url_prefix="/v1/retrieval")


@bp.post("/hybrid")
def hybrid() -> Response:
    """BM25 over the chunk texts, fused with the vector hits Node found, by reciprocal rank fusion. Node sends only the
    chunks of candidates the caller may search (tenant filtering happened before this call)."""
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send application/json.")
    payload = HybridRequest.model_validate(request.get_json(silent=True))
    hit_ids = None if payload.vector_hits is None else [h.id for h in payload.vector_hits]
    lexical, fused = rank_hybrid(payload.query, [Doc(c.id, c.text) for c in payload.chunks], hit_ids)
    body = HybridResponse(
        lexical_chunks=[RankedChunk(id=i, score=s) for i, s in lexical],
        fused=[FusedOwner(id=f.id, score=f.score, ranks=f.ranks) for f in fused],
    )
    return jsonify(body.model_dump(by_alias=True))

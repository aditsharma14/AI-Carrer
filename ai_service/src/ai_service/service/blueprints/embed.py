"""Embedding endpoint: text in, vectors out. The model loads on the first call, not at startup, so /health stays fast."""

from __future__ import annotations

from flask import Blueprint, Response, current_app, jsonify, request

from ai_service.capabilities.embeddings import Embedder
from ai_service.service.errors import ApiError
from ai_service.service.models import EmbedRequest, EmbedResponse

bp = Blueprint("embed", __name__, url_prefix="/v1")


@bp.post("/embed")
def embed() -> Response:
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send application/json.")
    payload = EmbedRequest.model_validate(request.get_json(silent=True))
    embedder: Embedder = current_app.config["EMBEDDER"]
    try:
        vectors = embedder.embed_many(payload.texts, payload.input_type)
    except ImportError as exc:  # the optional ONNX dependencies are not installed in this image
        raise ApiError(503, "embedding_unavailable", "The embedding backend is not installed in this deployment.") from exc
    body = EmbedResponse(model=embedder.model, dimensions=embedder.dimensions, vectors=vectors)
    return jsonify(body.model_dump(by_alias=True))

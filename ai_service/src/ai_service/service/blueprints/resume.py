"""Resume text to structured data through the provider chain, with the injection defenses (see capabilities/resume.py)."""

from __future__ import annotations

from flask import Blueprint, Response, current_app, jsonify, request

from ai_service.capabilities.llm.chain import LlmChain
from ai_service.capabilities.resume import structure_resume
from ai_service.service.blueprints._chain import chain_body
from ai_service.service.errors import ApiError
from ai_service.service.models import ResumeStructureRequest

bp = Blueprint("resume", __name__, url_prefix="/v1/resume")


@bp.post("/structure")
def structure() -> Response:
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send application/json.")
    payload = ResumeStructureRequest.model_validate(request.get_json(silent=True))
    chain: LlmChain = current_app.config["LLM"]
    out = structure_resume(chain, payload.text, list(payload.chain))
    extra = {"structuredData": out.structured_data, "security": out.security} if out.chain.ok else None
    return jsonify(chain_body(out.chain, extra))

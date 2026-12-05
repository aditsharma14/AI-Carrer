"""Chat completion through the provider chain. Node picks the chain and sends the prompt; this service holds the provider
credentials, calls the providers and reports who served it. A provider failure is a normal answer (HTTP 200, ``ok`` false), not a
server error, so Node can tell "the service is down" from "every provider is down"."""

from __future__ import annotations

from typing import Any

from flask import Blueprint, Response, current_app, jsonify, request

from ai_service.capabilities.llm.chain import LlmChain
from ai_service.service.errors import ApiError
from ai_service.service.models import LlmRequest

bp = Blueprint("llm", __name__, url_prefix="/v1/llm")


@bp.post("/complete")
def complete() -> Response:
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send application/json.")
    payload = LlmRequest.model_validate(request.get_json(silent=True))
    chain: LlmChain = current_app.config["LLM"]
    result = chain.complete(
        chain=list(payload.chain),
        messages=[{"role": m.role, "content": m.content} for m in payload.messages],
        schema=payload.output_schema,
        structured=payload.structured,
        tools=[t.model_dump(exclude_none=True) for t in payload.tools],
        agent=payload.agent,
    )
    body: dict[str, Any]
    if result.ok:
        body = {
            "ok": True,
            "content": result.content,
            "provider": result.provider,
            "model": result.model,
            "tokensIn": result.tokens_in,
            "tokensOut": result.tokens_out,
            "attempts": result.attempts,
            "latencyMs": result.latency_ms,
            "tried": result.tried,
        }
    else:
        error: dict[str, str] = {"code": result.error_code, "message": result.error_message}
        if result.error_provider:
            error["provider"] = result.error_provider
        body = {"ok": False, "error": error, "terminal": result.terminal, "tried": result.tried}
    return jsonify(body)

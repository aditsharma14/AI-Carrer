"""One career-coach model turn: build the careerCoach.v2 prompt from the turn's data and run it through the provider chain with the agent
envelope (a reply, or a tool call). The loop, the tools and the budgets stay with the caller (checkpoint (c))."""

from __future__ import annotations

from flask import Blueprint, Response, current_app, jsonify, request

from ai_service.capabilities.coach import coach_turn
from ai_service.capabilities.llm.chain import LlmChain
from ai_service.service.blueprints._chain import chain_body
from ai_service.service.errors import ApiError
from ai_service.service.models import CoachRequest

bp = Blueprint("coach", __name__, url_prefix="/v1/coach")


@bp.post("/complete")
def complete() -> Response:
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send application/json.")
    payload = CoachRequest.model_validate(request.get_json(silent=True))
    chain: LlmChain = current_app.config["LLM"]
    turn = {
        "message": payload.message,
        "history": [{"role": m.role, "text": m.text} for m in payload.history],
        "retrievedContext": [{"text": c.text} for c in payload.retrieved_context],
        "toolResult": payload.tool_result,
        "earlierSummary": payload.earlier_summary,
    }
    result = coach_turn(chain, turn, [t.model_dump(exclude_none=True) for t in payload.tools], list(payload.chain))
    return jsonify(chain_body(result, {"content": result.content} if result.ok else None))

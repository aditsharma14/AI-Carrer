"""One agent run, or the rest of one after an approval: the step loop of capabilities/agent, with its read tools calling back into Node.

HTTP 200 whether or not the run could be served (see ``ok``), like the provider endpoints: ``ok: false`` means "finish this on the
JavaScript loop" (no call-back configured, the call-back failed, every provider failed).
A run that paused for approval, hit a budget or completed is ``ok: true`` with its status.
The response carries the steps and the state for Node to store; nothing is stored here."""

from __future__ import annotations

from typing import Any

import httpx
from flask import Blueprint, Response, current_app, g, jsonify, request

from ai_service.capabilities.agent.callback import CallbackError, CallbackExecutor
from ai_service.capabilities.agent.coach_agent import ChainModel, CoachAgent
from ai_service.capabilities.agent.loop import AgentLoop, Budget, LoopState, Resume, ToolSpec
from ai_service.capabilities.llm.chain import LlmChain
from ai_service.capabilities.llm.errors import SAFE_MESSAGES
from ai_service.service.config import Settings
from ai_service.service.errors import ApiError
from ai_service.service.models import AgentRunRequest

bp = Blueprint("agent", __name__, url_prefix="/v1/agent")

CALLBACK_MESSAGES = {
    "timeout": "The tool call-back timed out.",
    "unreachable": "The tool call-back could not be reached.",
    "refused": "The tool call-back refused the run.",
    "error": "The tool call-back failed.",
    "bad_response": "The tool call-back answered with something unexpected.",
}


def _not_ok(code: str, message: str) -> Response:
    return jsonify({"ok": False, "error": {"code": code, "message": message}})


@bp.post("/run")
def run() -> Response:
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send application/json.")
    payload = AgentRunRequest.model_validate(request.get_json(silent=True))
    settings: Settings = current_app.config["SETTINGS"]
    if not settings.node_callback_url:
        return _not_ok("not_configured", "The tool call-back address is not configured.")
    callback_http: httpx.Client = current_app.config["CALLBACK_HTTP"]
    chain: LlmChain = current_app.config["LLM"]

    executor = CallbackExecutor(
        callback_http,
        settings.node_callback_url,
        settings.secret,
        payload.run_id,
        payload.callback_token,
        g.get("request_id"),
        settings.callback_timeout_ms,
    )
    spec = CoachAgent(
        payload.input.message,
        [{"role": m.role, "text": m.text} for m in payload.input.history],
        [{"text": c.text} for c in payload.input.retrieved_context],
        payload.input.earlier_summary,
    )
    tools = [ToolSpec(t.name, t.description, t.parameters, t.write, t.permitted) for t in payload.tools]
    budget = Budget(
        payload.budget.max_steps,
        payload.budget.max_total_tokens,
        payload.budget.max_wall_ms,
        payload.budget.max_tool_calls_per_step,
        payload.budget.max_tool_errors,
    )
    resume = None
    if payload.resume:
        r = payload.resume
        resume = Resume(
            LoopState.from_wire(
                {"results": r.state.results, "calls": r.state.calls, "toolErrors": r.state.tool_errors, "untrusted": r.state.untrusted}
            ),
            {
                "steps": r.usage.steps,
                "toolCalls": r.usage.tool_calls,
                "tokensIn": r.usage.tokens_in,
                "tokensOut": r.usage.tokens_out,
                "activeMs": r.usage.active_ms,
            },
            r.step_index,
        )
    loop = AgentLoop(spec, tools, ChainModel(chain, list(payload.chain)), executor, budget, allow_writes=payload.allow_writes)
    try:
        outcome = loop.run(resume)
    except CallbackError as err:
        return _not_ok("callback_failed", CALLBACK_MESSAGES.get(err.reason, "The tool call-back failed."))

    if outcome.status == "failed":  # every provider failed: Node's own chain (which ends at the stub) takes over
        code = outcome.error_code or "unavailable"
        return _not_ok(code, SAFE_MESSAGES.get(code, "The provider call failed."))
    body: dict[str, Any] = {
        "ok": True,
        "status": outcome.status,
        "reason": outcome.reason,
        "degraded": outcome.degraded,
        "usage": outcome.usage,
        "steps": outcome.steps,
        "state": outcome.state.to_wire(),
    }
    if outcome.status == "completed":
        body["reply"] = outcome.reply
    if outcome.pending is not None:
        body["pending"] = outcome.pending
    return jsonify(body)

"""The answer shape every provider-backed endpoint shares: HTTP 200 whether or not a provider served it (see ``ok``), so Node can tell
"the service is down" from "every provider is down"."""

from __future__ import annotations

from typing import Any

from ai_service.capabilities.llm.chain import ChainResult


def chain_body(result: ChainResult, extra: dict[str, Any] | None = None) -> dict[str, Any]:
    if result.ok:
        return {
            "ok": True,
            **(extra or {}),
            "provider": result.provider,
            "model": result.model,
            "tokensIn": result.tokens_in,
            "tokensOut": result.tokens_out,
            "attempts": result.attempts,
            "latencyMs": result.latency_ms,
            "tried": result.tried,
        }
    error: dict[str, str] = {"code": result.error_code, "message": result.error_message}
    if result.error_provider:
        error["provider"] = result.error_provider
    return {"ok": False, "error": error, "terminal": result.terminal, "tried": result.tried}

"""The fallback chain: providers are tried in the order Node names them, each behind its own circuit breaker; port of
``complete()`` in backend/src/ai/client/aiClient.js.

A provider outage (unreachable, timeout, rate limit, http error, bad key) counts toward its breaker and moves on. A content
failure (unusable output, max tokens, missing model) moves on but leaves the breaker alone, since the provider answered. Anything
else (for example a malformed prompt) is ``terminal``: another provider would fail the same way, so the chain stops."""

from __future__ import annotations

import time
from collections.abc import Callable
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any

import httpx

from ai_service.capabilities.llm.breaker import CircuitBreaker
from ai_service.capabilities.llm.chat import run_chat
from ai_service.capabilities.llm.config import LlmSettings
from ai_service.capabilities.llm.errors import CONTENT_CODES, OUTAGE_CODES, ProviderError
from ai_service.capabilities.llm.providers import make_send

Observer = Callable[[str, dict[str, Any]], None]


# The caller's deadline for this request, on the chain's clock (ms); set per request by the service app from X-Deadline-Ms.
DEADLINE_AT_MS: ContextVar[float | None] = ContextVar("deadline_at_ms", default=None)


@dataclass
class ChainResult:
    ok: bool
    tried: list[dict[str, str]] = field(default_factory=list)
    content: Any = None
    provider: str = ""
    model: str = ""
    tokens_in: int = 0
    tokens_out: int = 0
    attempts: int = 0
    latency_ms: int = 0
    error_code: str = ""
    error_provider: str = ""
    error_message: str = ""
    terminal: bool = False


class LlmChain:
    def __init__(
        self,
        settings: LlmSettings,
        http: httpx.Client,
        now_ms: Callable[[], float] | None = None,
        observe: Observer | None = None,
    ) -> None:
        self.settings = settings
        self.http = http
        self._now = now_ms or (lambda: time.monotonic() * 1000)
        self._observe = observe or (lambda event, fields: None)
        self._breakers: dict[str, CircuitBreaker] = {}

    def breaker(self, name: str) -> CircuitBreaker:
        if name not in self._breakers:
            self._breakers[name] = CircuitBreaker(self.settings.breaker_threshold, self.settings.breaker_cooldown_ms, self._now)
        return self._breakers[name]

    def states(self) -> dict[str, Any]:
        return {name: b.snapshot() for name, b in self._breakers.items()}

    def complete(
        self,
        *,
        chain: list[str],
        messages: list[dict[str, str]],
        schema: dict[str, Any] | None,
        structured: bool,
        tools: list[dict[str, Any]],
        agent: bool,
    ) -> ChainResult:
        result = ChainResult(ok=False)
        last: ProviderError | None = None
        last_provider = ""

        deadline = DEADLINE_AT_MS.get()
        for index, name in enumerate(chain):
            if deadline is not None and self._now() >= deadline:
                # The caller has already given up (Node answers itself), so another provider call would only spend money.
                result.tried.append({"provider": name, "outcome": "timeout"})
                result.error_code, result.error_provider, result.error_message = "timeout", name, ProviderError("timeout").safe_message
                return result
            config = self.settings.providers[name]
            breaker = self.breaker(name)
            if not breaker.can_request():
                result.tried.append({"provider": name, "outcome": "breaker_open"})
                continue
            started = self._now()
            try:
                out = run_chat(make_send(config, self.http), messages, schema, structured=structured, tools=tools, agent=agent)
            except ProviderError as err:
                last, last_provider = err, name
                outage = err.code in OUTAGE_CODES
                content = err.code in CONTENT_CODES
                result.tried.append({"provider": name, "outcome": err.code})
                if not outage and not content:
                    result.error_code, result.error_provider, result.error_message, result.terminal = err.code, name, err.safe_message, True
                    return result
                if outage:
                    breaker.record_failure()
                else:
                    breaker.record_success()  # it answered, so it is reachable
                self._observe("provider_failed", {"provider": name, "code": err.code, "willTryNext": index < len(chain) - 1})
                continue

            breaker.record_success()
            result.tried.append({"provider": name, "outcome": "served"})
            result.ok = True
            result.content = out["content"]
            result.provider = name
            result.model = config.model
            result.tokens_in = out["tokensIn"]
            result.tokens_out = out["tokensOut"]
            result.attempts = out["attempts"]
            result.latency_ms = round(self._now() - started)
            return result

        if last is not None:
            result.error_code, result.error_provider, result.error_message = last.code, last_provider, last.safe_message
        else:  # every provider's breaker was open: fail immediately instead of waiting
            result.error_code, result.error_message = "unavailable", ProviderError("unavailable").safe_message
        return result

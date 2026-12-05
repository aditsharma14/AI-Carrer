"""One error type for every provider, with the same ``code`` values the JavaScript uses."""

from __future__ import annotations

# The provider was unreachable or refused us: counts toward opening the breaker.
OUTAGE_CODES = frozenset({"unreachable", "timeout", "rate_limited", "http_error", "auth"})
# The provider answered but not usefully: try the next provider; the provider itself is healthy.
CONTENT_CODES = frozenset({"bad_output", "max_tokens", "model_missing"})

# Fixed texts. A provider's own error body can quote the prompt (and so resume text), so it is never copied into a message.
SAFE_MESSAGES = {
    "unreachable": "The provider could not be reached.",
    "timeout": "The provider did not respond in time.",
    "rate_limited": "The provider rate-limited the request.",
    "http_error": "The provider answered with an error status.",
    "auth": "The provider rejected the credentials, or none are configured.",
    "bad_output": "The model output did not match the expected shape.",
    "max_tokens": "The model output was cut off at the token limit.",
    "model_missing": "The configured model is not available at the provider.",
    "bad_prompt": "The prompt must contain a user message before any assistant turn.",
    "no_embeddings": "This provider has no embeddings API.",
    "unavailable": "Every provider's circuit breaker is open.",
}


class ProviderError(Exception):
    def __init__(self, code: str, *, status: int | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.status = status

    @property
    def safe_message(self) -> str:
        return SAFE_MESSAGES.get(self.code, "The provider call failed.")

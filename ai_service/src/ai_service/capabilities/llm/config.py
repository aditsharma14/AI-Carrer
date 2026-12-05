"""Provider settings, read from the service's own environment (the same variable names and defaults as backend/src/config/env.js).

API keys live only in this process's environment. They are never accepted in a request, and never logged or returned."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, field

DEFAULT_CHAT_MODELS = {"groq": "llama-3.3-70b-versatile", "huggingface": "openai/gpt-oss-120b:fastest", "ollama": "llama3.1"}
DEFAULT_JSON_MODES = {"groq": "json_object", "huggingface": "none", "ollama": "none"}
PROVIDERS = ("groq", "huggingface", "ollama")


@dataclass(frozen=True)
class ProviderConfig:
    name: str  # groq | huggingface | ollama
    label: str  # what messages call it
    wire: str  # openai | ollama
    key_env_var: str
    base_url: str
    api_key: str
    model: str
    max_tokens: int
    timeout_ms: int
    json_mode: str  # json_schema | json_object | none


def _int(env: Mapping[str, str], key: str, default: int) -> int:
    try:
        return int(env.get(key) or default) or default
    except ValueError:
        return default


@dataclass(frozen=True)
class LlmSettings:
    providers: dict[str, ProviderConfig] = field(default_factory=dict)
    breaker_threshold: int = 5
    breaker_cooldown_ms: int = 30000

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> LlmSettings:
        e = os.environ if env is None else env
        primary = e.get("AI_PROVIDER", "")
        max_tokens = _int(e, "AI_MAX_TOKENS", 4096)
        timeout_ms = _int(e, "AI_TIMEOUT_MS", 120000)

        def model(name: str) -> str:
            return (e.get("AI_MODEL") or DEFAULT_CHAT_MODELS[name]) if name == primary else DEFAULT_CHAT_MODELS[name]

        def json_mode(name: str) -> str:
            return (e.get("AI_JSON_MODE") or DEFAULT_JSON_MODES[name]) if name == primary else DEFAULT_JSON_MODES[name]

        def cfg(name: str, label: str, wire: str, key_env: str, base_url: str, api_key: str) -> ProviderConfig:
            return ProviderConfig(name, label, wire, key_env, base_url, api_key, model(name), max_tokens, timeout_ms, json_mode(name))

        providers = {
            "groq": cfg(
                "groq",
                "Groq",
                "openai",
                "GROQ_API_KEY",
                e.get("GROQ_BASE_URL") or "https://api.groq.com/openai/v1",
                e.get("GROQ_API_KEY", ""),
            ),
            "huggingface": cfg(
                "huggingface",
                "Hugging Face",
                "openai",
                "HF_TOKEN",
                e.get("HF_BASE_URL") or "https://router.huggingface.co/v1",
                e.get("HF_TOKEN", ""),
            ),
            "ollama": cfg("ollama", "Ollama", "ollama", "", e.get("OLLAMA_BASE_URL") or "http://localhost:11434", ""),
        }
        return cls(providers, _int(e, "AI_BREAKER_THRESHOLD", 5), _int(e, "AI_BREAKER_COOLDOWN_MS", 30000))

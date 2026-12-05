"""Service settings, read once from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass, field

from ai_service.capabilities.llm.config import LlmSettings


@dataclass(frozen=True)
class Settings:
    secret: str = ""  # shared HMAC secret; empty means "not configured": every authenticated call is refused
    max_body_bytes: int = 5_000_000
    skew_seconds: int = 60
    service_version: str = "0.1.0"
    log_level: str = "INFO"
    embedding_backend: str = "stub"  # stub (default, no model) | onnx (real model, lazy)
    llm: LlmSettings = field(default_factory=LlmSettings.from_env)  # provider keys come from this process's environment only
    node_callback_url: str = ""  # where the agent tools call back into Node (AI_NODE_CALLBACK_URL); never taken from a request
    callback_timeout_ms: int = 30000
    capabilities: tuple[str, ...] = field(
        default_factory=lambda: (
            "match.skills",
            "match.scoreJobs",
            "retrieval.hybrid",
            "embed.texts",
            "llm.complete",
            "resume.structure",
            "coach.complete",
            "agent.run",
        )
    )

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            secret=os.environ.get("AI_SERVICE_SECRET", ""),
            max_body_bytes=int(os.environ.get("AI_SERVICE_MAX_BODY_BYTES", "5000000")),
            skew_seconds=int(os.environ.get("AI_SERVICE_SKEW_SECONDS", "60")),
            log_level=os.environ.get("AI_SERVICE_LOG_LEVEL", "INFO"),
            embedding_backend=os.environ.get("AI_SERVICE_EMBEDDING_BACKEND", "stub"),
            node_callback_url=os.environ.get("AI_NODE_CALLBACK_URL", "").rstrip("/"),
            callback_timeout_ms=int(os.environ.get("AI_NODE_CALLBACK_TIMEOUT_MS", "30000")),
        )

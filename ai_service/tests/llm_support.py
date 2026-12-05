"""A scripted provider transport and a fake clock for the provider-layer tests. No network, no sleeping: time is a number the test moves."""

from __future__ import annotations

import json
from typing import Any

import httpx

from ai_service.capabilities.llm.chain import LlmChain
from ai_service.capabilities.llm.config import LlmSettings


class FakeClock:
    def __init__(self, start: float = 1_000_000) -> None:
        self.t = float(start)

    def __call__(self) -> float:
        return self.t

    def advance(self, ms: float) -> None:
        self.t += ms


class ScriptedProviders:
    """Replays canned provider answers in call order and records every request the service makes."""

    def __init__(self) -> None:
        self.script: list[dict[str, Any]] = []
        self.calls: list[dict[str, Any]] = []
        self.client = httpx.Client(transport=httpx.MockTransport(self._handle))

    def load(self, steps: list[dict[str, Any]]) -> None:
        self.script = [dict(s) for s in steps]
        self.calls = []

    def _handle(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(
            {
                "url": str(request.url),
                "authorization": request.headers.get("authorization"),
                "body": json.loads(request.content),
                "timeout": request.extensions.get("timeout"),
            }
        )
        if not self.script:
            raise AssertionError(f"the script ran out at {request.url}")
        step = self.script.pop(0)
        if step.get("throw") == "timeout":
            raise httpx.ReadTimeout("timed out", request=request)
        if step.get("throw") == "unreachable":
            raise httpx.ConnectError("refused", request=request)
        if "json" in step:
            return httpx.Response(step["status"], json=step["json"])
        return httpx.Response(step["status"], text=step.get("text", ""))


def make_chain(env: dict[str, str], providers: ScriptedProviders, clock: FakeClock, observe: Any = None) -> LlmChain:
    return LlmChain(LlmSettings.from_env(env), providers.client, clock, observe)


def ok_chat(text: str, finish: str = "stop") -> dict[str, Any]:
    return {
        "status": 200,
        "json": {
            "choices": [{"message": {"content": text}, "finish_reason": finish}],
            "usage": {"prompt_tokens": 11, "completion_tokens": 7},
        },
    }


def fail(status: int) -> dict[str, Any]:
    return {"status": status, "text": "provider error body that quotes the prompt: SECRET-RESUME-TEXT"}

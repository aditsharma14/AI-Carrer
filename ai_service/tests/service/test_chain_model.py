"""ChainModel turns one provider-chain result into the agent loop's reply (audit round 1, m4: two mutants survived).

Neither branch was exercised by a test that looked at the result: a failed call must raise ModelError with the chain's error code
(not return a reply), and a tool call in the content must become `tool_calls` (not an empty list)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from ai_service.capabilities.agent.coach_agent import ChainModel
from ai_service.capabilities.agent.loop import ModelError


class FakeChain:
    def __init__(self, result: Any) -> None:
        self.result = result
        self.seen: dict[str, Any] = {}

    def complete(self, **kwargs: Any) -> Any:
        self.seen = kwargs
        return self.result


def model(result: Any, names: list[str] | None = None, schema: dict[str, Any] | None = None) -> tuple[ChainModel, FakeChain]:
    chain = FakeChain(result)
    typed: Any = chain  # the real chain needs providers; the model only calls .complete
    return ChainModel(typed, names or ["groq"], schema), chain


def ok(content: dict[str, Any]) -> Any:
    return SimpleNamespace(ok=True, content=content, provider="p", model="m", tokens_in=3, tokens_out=4, latency_ms=5, error_code=None)


def test_a_failed_call_raises_with_the_error_code_of_the_chain() -> None:
    chat, _ = model(SimpleNamespace(ok=False, error_code="provider_unavailable"))
    with pytest.raises(ModelError) as raised:
        chat.complete([{"role": "user", "content": "hi"}], [], 1000.0)
    assert "provider_unavailable" in str(raised.value)


def test_a_reply_has_no_tool_calls_and_carries_the_usage() -> None:
    reply = model(ok({"reply": "hello"}))[0].complete([], [], 1000.0)
    assert reply.reply == "hello"
    assert reply.tool_calls == []
    assert reply.usage == {"provider": "p", "model": "m", "tokensIn": 3, "tokensOut": 4, "latencyMs": 5}


def test_a_tool_call_in_the_content_becomes_tool_calls() -> None:
    call = {"name": "getLatestSkillGap", "args": {}}
    reply = model(ok({"toolCall": call}))[0].complete([], [], 1000.0)
    assert reply.tool_calls == [call]
    assert reply.reply is None


def test_the_chain_is_asked_in_agent_mode_with_the_tools_and_the_schema() -> None:
    schema = {"type": "object"}
    chat, chain = model(ok({"reply": "x"}), ["groq", "hf"], schema)
    chat.complete([{"role": "user", "content": "q"}], [{"name": "t"}], 1000.0)
    assert chain.seen["chain"] == ["groq", "hf"]
    assert chain.seen["agent"] is True
    assert chain.seen["structured"] is True
    assert chain.seen["schema"] == schema
    assert chain.seen["tools"] == [{"name": "t"}]

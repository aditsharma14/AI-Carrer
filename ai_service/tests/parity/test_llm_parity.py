"""Parity of the provider layer with the JavaScript (docs/adr/0013, group 2a).

A model is not deterministic, so parity is NOT identical text. The goldens (backend/scripts/record-llm-goldens.js) are traces the
JavaScript produced from SCRIPTED providers: every HTTP request it made, what it returned or threw, and the circuit breaker
states after each call. Here the same scripts are replayed against the Python chain, with a fake clock, and the traces must match.

The one tolerance: the hint inside a repair turn ("That response was invalid (<hint>)") is worded by Zod in the JavaScript and by
this service for JSON Schema, so that sentence is masked. The structure, order and every other byte of every request is compared."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from tests.llm_support import FakeClock, ScriptedProviders, make_chain

from ai_service.capabilities.llm.chat import extract_json, normalize_messages, to_function_tools, to_strict_json_schema
from ai_service.capabilities.llm.errors import ProviderError

GOLDENS = Path(__file__).resolve().parents[1] / "goldens"
CHAIN = json.loads((GOLDENS / "llm_chain.golden.json").read_text(encoding="utf8"))
CHAT = json.loads((GOLDENS / "llm_chat.golden.json").read_text(encoding="utf8"))
HINT = re.compile(r"That response was invalid \(.*\)\. Reply with ONLY", re.S)


def mask(value: Any) -> Any:
    if isinstance(value, str):
        return HINT.sub("That response was invalid (<hint>). Reply with ONLY", value)
    if isinstance(value, list):
        return [mask(v) for v in value]
    if isinstance(value, dict):
        return {k: mask(v) for k, v in value.items()}
    return value


def env_for(scenario: dict[str, Any]) -> dict[str, str]:
    env = dict(CHAIN["env"])
    env["AI_PROVIDER"] = scenario["chain"].split(",")[0]
    if scenario["jsonMode"]:
        env["AI_JSON_MODE"] = scenario["jsonMode"]
    if scenario["config"] and "huggingfaceToken" in scenario["config"]:
        env["HF_TOKEN"] = scenario["config"]["huggingfaceToken"]
    return env


@pytest.mark.parametrize("scenario", CHAIN["scenarios"], ids=lambda s: s["name"])
def test_chain_trace_matches_the_javascript(scenario: dict[str, Any]) -> None:
    providers, clock = ScriptedProviders(), FakeClock()
    chain = make_chain(env_for(scenario), providers, clock)
    names = [n for n in scenario["chain"].split(",") if n != "stub"]  # the stub is finished by Node
    assert chain.settings.breaker_threshold == CHAIN["breaker"]["threshold"]
    assert chain.settings.breaker_cooldown_ms == CHAIN["breaker"]["cooldownMs"]

    for index, step in enumerate(scenario["steps"]):
        where = f"{scenario['name']} / step {index}"
        clock.advance(step["advanceMs"])
        providers.load(step["script"])
        req = step["request"]
        result = chain.complete(
            chain=names,
            messages=req["messages"],
            schema=req["schema"],
            structured=req["schema"] is not None,
            tools=req["tools"],
            agent=req["agent"],
        )

        seen = [
            {k: v for k, v in c.items() if k in ("url", "authorization", "body") and v is not None} for c in providers.calls
        ]  # JS omits an absent header
        assert mask(seen) == mask(step["calls"]), where
        assert providers.script == [], f"{where}: unused scripted responses"

        expected = step["outcome"]
        if scenario["stubServes"]:
            assert not result.ok and not result.terminal, where  # Node serves it from the stub
        elif expected["ok"]:
            assert result.ok, where
            assert result.content == expected["content"], where
            assert result.provider == expected["provider"], where
            assert (result.tokens_in, result.tokens_out) == (expected["tokensIn"], expected["tokensOut"]), where
        else:
            assert not result.ok and result.error_code == expected["errorCode"], where

        # the circuit breakers, after every call (JavaScript keys: only the providers this chain touched)
        assert {k: v for k, v in chain.states().items()} == step["breakers"], where


def test_the_scenarios_cover_the_behaviours_the_report_names() -> None:
    names = " | ".join(s["name"] for s in CHAIN["scenarios"])
    for needle in (
        "times out",
        "rate limited",
        "malformed JSON",
        "schema-invalid",
        "opens after two outages",
        "half-open",
        "all providers down",
        "every breaker open",
        "stub is the last resort",
    ):
        assert needle in names, needle


def test_normalize_messages_matches() -> None:
    for case in CHAT["messageCases"]:
        if "errorCode" in case:
            with pytest.raises(ProviderError) as err:
                normalize_messages(
                    case["messages"]
                    if all("content" in m for m in case["messages"])
                    else [{**m, "content": m.get("content")} for m in case["messages"]]
                )
            assert err.value.code == case["errorCode"]
        else:
            assert normalize_messages([{**m, "content": m.get("content", "")} for m in case["messages"]]) == case["normalized"]


def test_strict_schema_and_raw_schema_match() -> None:
    for case in CHAT["schemaCases"]:
        assert to_strict_json_schema(case["raw"]) == case["strict"], case["promptVersion"]


def test_tool_wire_format_matches() -> None:
    for case in CHAT["toolCases"]:
        assert to_function_tools(case["tools"]) == case["wire"]


def test_extract_json_matches() -> None:
    for case in CHAT["extractCases"]:
        if case.get("error"):
            with pytest.raises(ValueError):
                extract_json(case["text"])
        else:
            assert extract_json(case["text"]) == case["value"], case["text"]

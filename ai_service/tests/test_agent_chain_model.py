"""The agent loop over the real provider chain (httpx on a scripted transport, a fake clock): the tool call travels as the provider's own
tool-call format, comes back as the agent envelope, runs through the injected executor, and its result reaches the next prompt."""

from __future__ import annotations

import json
from typing import Any

from tests.llm_support import FakeClock, ScriptedProviders, fail, make_chain, ok_chat

from ai_service.capabilities.agent.coach_agent import ChainModel, CoachAgent
from ai_service.capabilities.agent.loop import AgentLoop, Budget, ToolSpec

ENV = {"AI_PROVIDER": "groq", "GROQ_API_KEY": "gsk_FAKE_agent_key_0123456789", "GROQ_BASE_URL": "http://groq.test/v1"}
BUDGET = Budget()
LOOKUP = ToolSpec("lookup", "Look a value up.", {"type": "object", "properties": {"key": {"type": "string"}}})
TOOL_CALL = {
    "status": 200,
    "json": {
        "choices": [
            {
                "message": {"content": None, "tool_calls": [{"function": {"name": "lookup", "arguments": json.dumps({"key": "a"})}}]},
                "finish_reason": "tool_calls",
            }
        ],
        "usage": {"prompt_tokens": 30, "completion_tokens": 5},
    },
}


class Executor:
    def __init__(self) -> None:
        self.calls: list[tuple[str, Any]] = []

    def execute(self, tool: str, args: Any) -> dict[str, Any]:
        self.calls.append((tool, args))
        return {
            "ok": True,
            "data": {"value": 42},
            "trace": {"tool": tool, "args": json.dumps(args), "attempts": 1, "outcome": "ok", "latencyMs": 0},
        }


def build(providers: ScriptedProviders, clock: FakeClock, executor: Executor) -> AgentLoop:
    chain = make_chain(ENV, providers, clock)
    spec = CoachAgent("What next?", [], [{"text": "Built APIs."}], None)
    return AgentLoop(spec, [LOOKUP], ChainModel(chain, ["groq"]), executor, BUDGET, clock)


def test_a_tool_call_then_an_answer_through_the_provider_chain() -> None:
    providers, clock, executor = ScriptedProviders(), FakeClock(), Executor()
    providers.load([TOOL_CALL, ok_chat("The value is 42.")])
    outcome = build(providers, clock, executor).run()

    assert (outcome.status, outcome.reason, outcome.reply) == ("completed", "answered", "The value is 42.")
    assert executor.calls == [("lookup", {"key": "a"})]
    assert [t["function"]["name"] for t in providers.calls[0]["body"]["tools"]] == ["lookup"]  # offered to the provider as a tool
    assert "42" in json.dumps(providers.calls[1]["body"]["messages"])  # the result reached the second prompt
    assert outcome.usage["tokensIn"] > 0 and outcome.usage["steps"] == 2 and outcome.usage["toolCalls"] == 1
    assert [s["type"] for s in outcome.steps] == ["model", "tool", "model"]
    assert outcome.steps[0]["provider"] == "groq"


def test_every_provider_failing_ends_the_run_as_failed_with_the_chain_error_code() -> None:
    providers, clock, executor = ScriptedProviders(), FakeClock(), Executor()
    providers.load([fail(500)])
    outcome = build(providers, clock, executor).run()
    assert (outcome.status, outcome.reason, outcome.error_code) == ("failed", "model_error", "http_error")
    assert outcome.steps == [
        {"index": 0, "type": "model", "promptVersion": "careerCoach.v2", "outcome": "error", "errorCode": "http_error", "latencyMs": 0}
    ]
    assert executor.calls == []


def test_the_provider_key_never_enters_the_record_or_the_state() -> None:
    providers, clock, executor = ScriptedProviders(), FakeClock(), Executor()
    providers.load([TOOL_CALL, ok_chat("Done.")])
    outcome = build(providers, clock, executor).run()
    assert "gsk_FAKE_agent_key" not in json.dumps([outcome.steps, outcome.state.to_wire(), outcome.reply])

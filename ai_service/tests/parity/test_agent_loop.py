"""The Python step loop against traces recorded from the JavaScript runtime (backend/scripts/record-agent-goldens.js).

Each scenario ran the real runtime.js, tool.js, careerCoach agent and prompt in Node with a scripted model. Here the same model script
drives the Python loop on a fake clock, and the tool executions Node recorded are replayed (Python never executes a tool). Compared exactly: the
prompt and the tools offered at every model call, the steps written to the run record, and how the run ended. Not compared: wall-clock
fields (the goldens fix them), and the reply when a budget ended the run (Node computes that fallback from the state)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from tests.llm_support import FakeClock

from ai_service.capabilities.agent.coach_agent import CoachAgent
from ai_service.capabilities.agent.loop import AgentLoop, Budget, ModelError, ModelReply, ToolSpec

GOLDEN = json.loads((Path(__file__).resolve().parents[1] / "goldens" / "agent_loop.golden.json").read_text(encoding="utf8"))
SCENARIOS: list[dict[str, Any]] = GOLDEN["scenarios"]


class ScriptedModel:
    """The Python twin of backend/src/ai/runtime/scriptedModel.js."""

    def __init__(self, script: list[dict[str, Any]], clock: FakeClock) -> None:
        self.script = list(script)
        self.clock = clock
        self.calls: list[dict[str, Any]] = []

    def complete(self, messages: list[dict[str, str]], tools: list[dict[str, Any]], remaining_ms: float) -> ModelReply:
        self.calls.append({"messages": messages, "tools": [t["name"] for t in tools]})
        if not self.script:
            raise AssertionError("the script ran out")
        step = self.script.pop(0)
        if step.get("delayMs"):
            self.clock.advance(step["delayMs"])
        if "throwCode" in step:
            raise ModelError(step["throwCode"] or "Error")  # a JavaScript error without a code is recorded by its name
        usage = {
            "provider": "scripted",
            "model": "script",
            "tokensIn": 0,
            "tokensOut": 0,
            "latencyMs": step.get("delayMs", 0),
            **step.get("usage", {}),
        }
        calls = step.get("toolCalls") or ([step["toolCall"]] if step.get("toolCall") else [])
        return ModelReply(reply=None if calls else step.get("reply"), tool_calls=calls, usage=usage)


class Recorded:
    """Replays the tool outcomes Node recorded, in order, and insists the loop asks for the same calls."""

    def __init__(self, executions: list[dict[str, Any]]) -> None:
        self.queue = list(executions)

    def execute(self, tool: str, args: Any) -> dict[str, Any]:
        assert self.queue, f"an unexpected tool execution: {tool}"
        expected = self.queue.pop(0)
        assert (tool, args) == (expected["tool"], expected["args"])
        outcome: dict[str, Any] = expected["outcome"]
        return outcome


def run_scenario(s: dict[str, Any]) -> tuple[Any, ScriptedModel, Recorded]:
    clock = FakeClock()
    model = ScriptedModel(s["model"], clock)
    executor = Recorded(s["toolExecutions"])
    spec = CoachAgent(
        message=s["input"]["message"],
        history=s["input"]["history"],
        retrieved_context=s["input"]["retrievedContext"],
        earlier_summary=s["input"]["earlierSummary"],
    )
    tools = [ToolSpec(t["name"], t["description"], t["parameters"], t["write"], t["permitted"]) for t in s["tools"]]
    outcome = AgentLoop(spec, tools, model, executor, Budget.from_wire(s["budget"]), clock).run()
    return outcome, model, executor


@pytest.mark.parametrize("scenario", SCENARIOS, ids=[s["name"] for s in SCENARIOS])
def test_the_loop_reproduces_the_javascript_run(scenario: dict[str, Any]) -> None:
    outcome, model, executor = run_scenario(scenario)
    expected = scenario["expected"]

    # what the model was shown at every call: the prompt (built from the folded results so far) and the tools offered
    assert [{"messages": c["messages"], "tools": c["tools"]} for c in model.calls] == [
        {"messages": c["messages"], "tools": c["tools"]} for c in expected["calls"]
    ]
    assert not executor.queue, "a recorded tool execution was never requested"
    assert outcome.steps == expected["steps"]

    want = expected["outcome"]
    assert (outcome.status, outcome.reason) == (want["status"], want["reason"])
    assert {k: v for k, v in outcome.usage.items() if k != "activeMs"} == {k: v for k, v in want["usage"].items() if v is not None}
    assert outcome.degraded == want.get("degraded", False)
    if "reply" in want:
        assert outcome.reply == want["reply"]
    if "threw" in want:
        assert outcome.error_code == want["threw"]


def test_every_golden_scenario_ends_a_different_way_or_exercises_a_different_policy() -> None:
    reasons = {(s["expected"]["outcome"]["status"], s["expected"]["outcome"]["reason"]) for s in SCENARIOS}
    assert {
        ("completed", "answered"),
        ("budget_exceeded", "max_steps"),
        ("budget_exceeded", "max_tokens"),
        ("budget_exceeded", "max_tool_calls_per_step"),
        ("budget_exceeded", "max_time"),
        ("failed", "model_error"),
    } <= reasons
    codes = {st.get("errorCode") for s in SCENARIOS for st in s["expected"]["steps"]}
    assert {
        "unknown_tool",
        "not_permitted",
        "duplicate_call",
        "invalid_arguments",
        "tool_failed",
        "timeout",
        "tool_disabled",
        "tool_not_available",
    } <= codes
    assert any(st.get("flagged") for s in SCENARIOS for st in s["expected"]["steps"])

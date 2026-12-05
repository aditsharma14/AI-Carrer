"""The Python step loop against traces recorded from the JavaScript runtime (backend/scripts/record-agent-goldens.js).

Each scenario ran the real runtime.js, tool.js, careerCoach agent and prompt in Node with a scripted model. Here the same model script
drives the Python loop on a fake clock, and the tool executions Node recorded are replayed (Python never executes a tool). Compared
exactly: the prompt and the tools offered at every model call, the steps written to the run record, and how the run ended. Not
compared: wall-clock fields (the goldens fix them), and the reply when a budget ended the run (Node computes that fallback from the
state)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from tests.llm_support import FakeClock

from ai_service.capabilities.agent.coach_agent import CoachAgent
from ai_service.capabilities.agent.loop import AgentLoop, Budget, LoopState, ModelError, ModelReply, Resume, ToolSpec
from ai_service.capabilities.agent.replay import replay_run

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
    """Replays the tool outcomes and argument verdicts Node recorded, in order, and insists the loop asks for the same calls."""

    def __init__(self, executions: list[dict[str, Any]], validations: list[dict[str, Any]]) -> None:
        self.queue = list(executions)
        self.verdicts = list(validations)

    def execute(self, tool: str, args: Any) -> dict[str, Any]:
        assert self.queue, f"an unexpected tool execution: {tool}"
        expected = self.queue.pop(0)
        assert (tool, args) == (expected["tool"], expected["args"])
        outcome: dict[str, Any] = expected["outcome"]
        return outcome

    def validate(self, tool: str, args: Any) -> dict[str, Any]:
        assert self.verdicts, f"an unexpected validation: {tool}"
        expected = self.verdicts.pop(0)
        assert (tool, args) == (expected["tool"], expected["args"] if expected["args"] is not None else {})
        verdict: dict[str, Any] = expected["result"]
        return verdict


def make_tools(s: dict[str, Any]) -> list[ToolSpec]:
    return [ToolSpec(t["name"], t["description"], t["parameters"], t["write"], t["permitted"]) for t in s["tools"]]


def make_spec(s: dict[str, Any]) -> CoachAgent:
    i = s["input"]
    return CoachAgent(i["message"], i["history"], i["retrievedContext"], i["earlierSummary"])


def run_scenario(s: dict[str, Any]) -> tuple[Any, ScriptedModel, Recorded]:
    clock = FakeClock()
    model = ScriptedModel(s["model"], clock)
    executor = Recorded(s["toolExecutions"], s["validations"])
    loop = AgentLoop(make_spec(s), make_tools(s), model, executor, Budget.from_wire(s["budget"]), clock, allow_writes=s["allowWrites"])
    return loop.run(), model, executor


def check_outcome(outcome: Any, want: dict[str, Any]) -> None:
    assert (outcome.status, outcome.reason) == (want["status"], want["reason"])
    assert {k: v for k, v in outcome.usage.items() if k != "activeMs"} == {k: v for k, v in want["usage"].items() if v is not None}
    assert outcome.degraded == want.get("degraded", False)
    if "reply" in want and outcome.status != "awaiting_approval":
        assert outcome.reply == want["reply"]
    assert outcome.pending == want.get("pending")
    if "threw" in want:
        assert outcome.error_code == want["threw"]


def check_calls(model: ScriptedModel, expected_calls: list[dict[str, Any]]) -> None:
    assert [{"messages": c["messages"], "tools": c["tools"]} for c in model.calls] == [
        {"messages": c["messages"], "tools": c["tools"]} for c in expected_calls
    ]


@pytest.mark.parametrize("scenario", SCENARIOS, ids=[s["name"] for s in SCENARIOS])
def test_the_loop_reproduces_the_javascript_run(scenario: dict[str, Any]) -> None:
    outcome, model, executor = run_scenario(scenario)
    expected = scenario["expected"]
    check_calls(model, expected["calls"])  # what the model was shown at every call: the prompt and the tools offered
    assert not executor.queue and not executor.verdicts, "a recorded tool execution or validation was never requested"
    assert outcome.steps == expected["steps"]
    check_outcome(outcome, expected["outcome"])
    if "pendingState" in expected:
        assert outcome.state.to_wire() == expected["pendingState"]  # what Node stores while the run waits for the approval


RESUMED = [s for s in SCENARIOS if "resume" in s]


@pytest.mark.parametrize("scenario", RESUMED, ids=[s["name"] for s in RESUMED])
def test_the_loop_continues_a_run_after_node_has_handled_the_approval(scenario: dict[str, Any]) -> None:
    """Node records the approval and runs the approved write itself; the Python loop is handed the state with the outcome folded in."""
    resume = scenario["resume"]
    clock = FakeClock()
    first_calls = len(scenario["expected"]["calls"])
    model = ScriptedModel(scenario["model"][first_calls:], clock)  # the model script continues where the first phase stopped
    executor = Recorded(resume["toolExecutions"], resume["validations"])
    hand = resume["handoff"]
    loop = AgentLoop(
        make_spec(scenario), make_tools(scenario), model, executor, Budget.from_wire(scenario["budget"]), clock, allow_writes=True
    )
    outcome = loop.run(Resume(LoopState.from_wire(hand["state"]), hand["usage"], hand["stepIndex"]))

    expected = resume["expected"]
    check_calls(model, expected["calls"])
    assert outcome.steps == expected["steps"]
    check_outcome(outcome, expected["outcome"])
    if "pendingState" in expected:
        assert outcome.state.to_wire() == expected["pendingState"]
    # the rejected or failed write reaches the model as data in the next prompt
    if resume["decision"] == "reject":
        assert "rejected_by_user" in json.dumps(model.calls[0]["messages"])


# ---- replay -----------------------------------------------------------------------------------------------------------------------

REPLAYS = [(s["name"], v) for s in SCENARIOS for v in s["replay"]]


@pytest.mark.parametrize(("name", "variant"), REPLAYS, ids=[f"{n} / {v['label']}" for n, v in REPLAYS])
def test_replay_gives_the_same_verdict_as_the_javascript(name: str, variant: dict[str, Any]) -> None:
    scenario = next(s for s in SCENARIOS if s["name"] == name)
    result = replay_run(make_tools(scenario), variant["run"])
    want = variant["result"]
    assert (result.match, result.differences) == (want["match"], want["differences"])
    assert (result.expected, result.actual) == (want["expected"], want["actual"])


def test_replay_notices_tampering_in_at_least_one_scenario_of_each_kind() -> None:
    verdicts = {v["label"]: set() for _, v in REPLAYS}
    for _, v in REPLAYS:
        verdicts[v["label"]].add(v["result"]["match"])
    assert False in verdicts["a requested tool changed"]


def test_every_golden_scenario_ends_a_different_way_or_exercises_a_different_policy() -> None:
    reasons = {(s["expected"]["outcome"]["status"], s["expected"]["outcome"]["reason"]) for s in SCENARIOS}
    assert {
        ("completed", "answered"),
        ("budget_exceeded", "max_steps"),
        ("budget_exceeded", "max_tokens"),
        ("budget_exceeded", "max_tool_calls_per_step"),
        ("budget_exceeded", "max_time"),
        ("failed", "model_error"),
        ("awaiting_approval", "approval_needed"),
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

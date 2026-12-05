import pytest

from ai_service.lab.ab import arm_table, compare_arms, f1_from
from ai_service.lab.stats import wilson_interval
from ai_service.lab.traces import budget_exhaustions, distribution, outcome_table, runs_frame, tool_error_taxonomy


def arm(rows):
    return [{"id": str(i), "tp": tp, "fp": fp, "fn": fn, "trapHits": 0, "traps": 1, "error": None} for i, (tp, fp, fn) in enumerate(rows)]


def test_f1_known_answers():
    assert f1_from(2, 0, 2) == pytest.approx(2 * 1.0 * 0.5 / 1.5)
    assert f1_from(0, 0, 0) == 0.0


def test_identical_arms_have_zero_difference():
    rows = arm([(3, 1, 2)] * 20)
    ab = {"arms": {"v1": rows, "v2": rows}}
    result = compare_arms(ab, n_boot=200, n_perm=500)
    assert result["identical"] and result["diff"] == 0.0 and result["p"] == 1.0


def test_a_clearly_better_arm_is_detected():
    worse = arm([(2, 3, 4)] * 30)
    better = arm([(5, 1, 1)] * 30)
    result = compare_arms({"arms": {"v1": worse, "v2": better}}, n_boot=300, n_perm=3000)
    assert result["diff"] > 0.3 and result["ci_low"] > 0 and result["p"] < 0.01 and not result["identical"]
    table = arm_table({"arms": {"v1": worse, "v2": better}}, n_boot=300)
    assert table[1]["f1"] > table[0]["f1"] and table[0]["f1_low"] <= table[0]["f1"] <= table[0]["f1_high"]


def test_wilson_known_answers():
    low, high = wilson_interval(0, 10)
    assert low == 0.0 and 0.25 < high < 0.35
    low, high = wilson_interval(50, 100)
    assert low == pytest.approx(0.404, abs=0.005) and high == pytest.approx(0.596, abs=0.005)
    assert wilson_interval(0, 0) == (0.0, 1.0)


def run(status, reason, steps, tool_steps=(), tokens=(100, 10), latency=500):
    return {
        "id": "x",
        "agent": "a",
        "scenario": "s",
        "status": status,
        "reason": reason,
        "usage": {"steps": steps, "toolCalls": len(tool_steps), "tokensIn": tokens[0], "tokensOut": tokens[1], "activeMs": 1},
        "steps": [{"type": "model", "latencyMs": latency}] + list(tool_steps),
    }


RUNS = [
    run("completed", "answered", 2, [{"type": "tool", "tool": "lookup", "outcome": "ok"}]),
    run(
        "completed",
        "answered",
        3,
        [
            {"type": "tool", "tool": "lookup", "outcome": "error", "errorCode": "invalid_arguments"},
            {"type": "tool", "tool": "lookup", "outcome": "ok"},
        ],
    ),
    run("budget_exceeded", "max_steps", 6),
    run("budget_exceeded", "max_steps", 6),
]


def test_trace_analysis_known_answers():
    frame = runs_frame(RUNS)
    outcomes = {(o["status"], o["reason"]): o for o in outcome_table(frame)}
    assert outcomes[("completed", "answered")]["share"] == 0.5
    assert outcomes[("budget_exceeded", "max_steps")]["runs"] == 2
    errors = tool_error_taxonomy(RUNS)
    assert errors == [{"tool": "lookup", "error": "invalid_arguments", "count": 1, "share_of_tool_calls": pytest.approx(1 / 3)}]
    budgets = budget_exhaustions(frame)
    assert budgets[0]["budget"] == "max_steps" and budgets[0]["share_of_runs"] == 0.5
    steps = [d for d in distribution(frame) if d["status"] == "budget_exceeded" and d["metric"] == "steps"][0]
    assert steps["p50"] == 6 and steps["max"] == 6

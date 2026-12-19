"""Analysis of AgentRun traces, and a generator of synthetic ones that drives the Python agent loop (no JavaScript involved)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

# The simulation moved to traces_sim; its public names stay importable from here.
from ai_service.lab.traces_sim import (  # noqa: F401
    INPUT_KEY,
    RETRIES,
    TOOLS,
    LabExecutor,
    Rng,
    ScriptedAgent,
    ScriptedModel,
    _draw,  # noqa: F401
    load_traces,
    scenarios,
    simulate,
)  # noqa: F401

from .stats import wilson_interval


def runs_frame(runs):
    rows = []
    for r in runs:
        model_steps = [s for s in r["steps"] if s["type"] == "model"]
        rows.append(
            {
                "id": r["id"],
                "agent": r["agent"],
                "scenario": r.get("scenario"),
                "status": r["status"],
                "reason": r["reason"],
                "steps": r["usage"]["steps"],
                "tool_calls": r["usage"]["toolCalls"],
                "tokens": r["usage"]["tokensIn"] + r["usage"]["tokensOut"],
                "latency_ms": sum(s.get("latencyMs", 0) for s in model_steps),
            }
        )
    return pd.DataFrame(rows)


def outcome_table(frame):
    """Share of runs per (status, reason) with a Wilson 95% interval."""
    n = len(frame)
    rows = []
    for (status, reason), group in frame.groupby(["status", "reason"]):
        low, high = wilson_interval(len(group), n)
        rows.append({"status": status, "reason": reason, "runs": len(group), "share": len(group) / n, "ci_low": low, "ci_high": high})
    return sorted(rows, key=lambda r: -r["runs"])


def tool_error_taxonomy(runs):
    """Tool calls that ended in an error, by tool and error code, with the share of all tool calls."""
    counts = {}
    total_calls = 0
    for r in runs:
        for s in r["steps"]:
            if s["type"] != "tool":
                continue
            total_calls += 1
            if s.get("outcome") == "error":
                key = (s["tool"], s.get("errorCode", "unknown"))
                counts[key] = counts.get(key, 0) + 1
    return [
        {"tool": t, "error": e, "count": c, "share_of_tool_calls": c / total_calls}
        for (t, e), c in sorted(counts.items(), key=lambda kv: -kv[1])
    ]


def budget_exhaustions(frame):
    n = len(frame)
    hit = frame[frame.status == "budget_exceeded"]
    return [
        {"budget": reason, "runs": int(len(g)), "share_of_runs": len(g) / n, "agents": sorted(g.agent.unique().tolist())}
        for reason, g in hit.groupby("reason")
    ]


def distribution(frame):
    """Quantiles of steps, tokens and model latency by final status."""
    rows = []
    for status, group in frame.groupby("status"):
        for metric in ("steps", "tokens", "latency_ms"):
            values = group[metric].to_numpy(dtype=float)
            p50, p90, p99 = np.quantile(values, [0.5, 0.9, 0.99])
            rows.append(
                {"status": status, "metric": metric, "n": int(len(values)), "p50": p50, "p90": p90, "p99": p99, "max": values.max()}
            )
    return rows


def run_summary(run: dict[str, Any]) -> list[Any]:
    """What two runtimes must agree on for one run (the shape of tests/goldens/traces_js.golden.json)."""
    steps = run["steps"]
    usage = run["usage"]
    tools = [[s["tool"], s.get("outcome"), s.get("errorCode")] for s in steps if s["type"] == "tool"]
    model_ms = sum(s.get("latencyMs", 0) for s in steps if s["type"] == "model")
    return [
        run["scenario"], run["status"], run["reason"], usage["steps"], usage["toolCalls"], usage["tokensIn"], usage["tokensOut"],
        model_ms, tools, [s["type"] for s in steps],
    ]  # fmt: skip


def compare_with_javascript(runs: list[dict[str, Any]], reference: dict[str, Any]) -> dict[str, Any]:
    """Run by run, did the Python loop do what the JavaScript runtime did on the same seed? Returns the count and the first differences."""
    expected = reference["runs"]
    differing = [i for i, (a, b) in enumerate(zip(runs, expected, strict=False)) if run_summary(a) != b]
    return {"runs": len(runs), "reference_runs": len(expected), "differing": len(differing), "first": differing[:5]}

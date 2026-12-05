"""Analysis of AgentRun traces (exported by backend/scripts/export-agent-runs.js)."""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd

from .data import REPO
from .stats import wilson_interval

SCRIPT = REPO / "backend" / "scripts" / "export-agent-runs.js"


def load_traces(path):
    return json.loads(Path(path).read_text(encoding="utf8"))


def run_export(runs=400, seed=1, timeout=600):
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "traces.json"
        cmd = ["node", str(SCRIPT), "--out", str(out), "--runs", str(runs), "--seed", str(seed)]
        done = subprocess.run(
            cmd,
            cwd=REPO / "backend",
            env=os.environ.copy(),
            capture_output=True,
            text=True,
            encoding="utf8",
            errors="replace",
            timeout=timeout,
        )
        if done.returncode != 0:
            raise RuntimeError(f"export-agent-runs failed: {done.stderr[-400:]}")
        return load_traces(out)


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

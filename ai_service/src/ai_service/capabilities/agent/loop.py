"""The budgeted step loop. One run is a sequence of steps; each step is one model call, and the model either answers (the run is done) or
asks for tools, whose results are folded into the next prompt as data. A port of ``drive`` and ``handleCall`` in
backend/src/ai/runtime/runtime.js, minus the approval pause and resume (checkpoint c2).

What is deliberately not here, because it belongs to Node: executing a tool (argument validation, retries, timeouts, the output size cap,
the injection scan of the output), reading the caller's role (Node sends each tool with ``permitted`` already decided), the AgentRun
store, and the deterministic fallback reply when a budget ends the run (Node fills it in from the returned state)."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from ai_service.capabilities.agent.redact import UNDEFINED, js_stringify, redact_secrets, summarize

# a refusal that is the runtime's own policy, not a failure of the tool: it does not count toward withdrawing the tool
NOT_COUNTED = {"unknown_tool", "tool_not_available", "not_permitted"}


@dataclass(frozen=True)
class Budget:
    max_steps: int = 6
    max_total_tokens: int = 20000
    max_wall_ms: int = 60000
    max_tool_calls_per_step: int = 3
    max_tool_errors: int = 2

    @classmethod
    def from_wire(cls, raw: dict[str, Any]) -> Budget:
        return cls(
            max_steps=int(raw["maxSteps"]),
            max_total_tokens=int(raw["maxTotalTokens"]),
            max_wall_ms=int(raw["maxWallMs"]),
            max_tool_calls_per_step=int(raw["maxToolCallsPerStep"]),
            max_tool_errors=int(raw["maxToolErrors"]),
        )


@dataclass(frozen=True)
class ToolSpec:
    """What the loop knows about a tool: what the model is shown, whether it writes, and whether the caller's role may use it."""

    name: str
    description: str
    parameters: dict[str, Any]
    write: bool = False
    permitted: bool = True

    def for_model(self) -> dict[str, Any]:
        return {"name": self.name, "description": self.description, "parameters": self.parameters}


class ModelError(Exception):
    """The model call failed. ``code`` is what the AgentRun records (``err.code || err.name`` in the JavaScript)."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass
class ModelReply:
    reply: Any = None
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    usage: dict[str, Any] = field(default_factory=dict)


class ModelPort(Protocol):
    def complete(self, messages: list[dict[str, str]], tools: list[dict[str, Any]], remaining_ms: float) -> ModelReply: ...


class ToolExecutor(Protocol):
    def execute(self, tool: str, args: Any) -> dict[str, Any]:
        """Runs one allowed read call. Never raises: ``{ok: True, data, trace}`` or ``{ok: False, error: {code, message}, trace}``."""
        ...


class AgentSpec(Protocol):
    name: str
    prompt_version: str

    def build_messages(self, folded: Any) -> list[dict[str, str]]: ...


@dataclass
class LoopState:
    results: list[dict[str, Any]] = field(default_factory=list)
    calls: list[str] = field(default_factory=list)
    tool_errors: dict[str, int] = field(default_factory=dict)
    untrusted: bool = False

    def to_wire(self) -> dict[str, Any]:
        return {"results": self.results, "calls": self.calls, "toolErrors": self.tool_errors, "untrusted": self.untrusted}

    @classmethod
    def from_wire(cls, raw: dict[str, Any]) -> LoopState:
        return cls(list(raw["results"]), list(raw["calls"]), dict(raw["toolErrors"]), bool(raw["untrusted"]))


@dataclass
class Outcome:
    status: str  # completed | budget_exceeded | failed
    reason: str
    reply: Any
    usage: dict[str, int]
    steps: list[dict[str, Any]]
    state: LoopState
    error_code: str | None = None

    @property
    def degraded(self) -> bool:
        return self.status == "budget_exceeded"


def fold_results(results: list[dict[str, Any]]) -> Any:
    if not results:
        return None
    if len(results) == 1:
        only = results[0]
        return only["data"] if only["ok"] else {"error": only["error"]}
    return [{"tool": r["tool"], "result": r["data"]} if r["ok"] else {"tool": r["tool"], "error": r["error"]} for r in results]


def _strip_undefined(step: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in step.items() if v is not None and v is not UNDEFINED}


class AgentLoop:
    def __init__(
        self,
        spec: AgentSpec,
        tools: list[ToolSpec],
        model: ModelPort,
        executor: ToolExecutor,
        budget: Budget,
        now_ms: Callable[[], float] | None = None,
    ) -> None:
        self.spec = spec
        self.tools = tools
        self.model = model
        self.executor = executor
        self.budget = budget
        self._now = now_ms or (lambda: time.monotonic() * 1000)

    # -- one run -----------------------------------------------------------------------------------------------------------------

    def run(self) -> Outcome:
        budget = self.budget
        state = LoopState()
        usage = {"steps": 0, "toolCalls": 0, "tokensIn": 0, "tokensOut": 0, "activeMs": 0}
        steps: list[dict[str, Any]] = []
        started = self._now()

        def spent() -> int:
            return int(usage["activeMs"] + (self._now() - started))

        def record(step: dict[str, Any]) -> None:
            stored = {"index": len(steps), **_strip_undefined(redact_secrets(step))}
            stored.pop("validatedArgs", None)
            steps.append(stored)

        def finish(status: str, reason: str, reply: Any = None, error_code: str | None = None) -> Outcome:
            usage["activeMs"] = spent()
            return Outcome(status, reason, reply, dict(usage), steps, state, error_code)

        while True:
            if usage["steps"] >= budget.max_steps:
                return finish("budget_exceeded", "max_steps")
            if usage["tokensIn"] + usage["tokensOut"] >= budget.max_total_tokens:
                return finish("budget_exceeded", "max_tokens")
            remaining = budget.max_wall_ms - spent()
            if remaining <= 0:
                return finish("budget_exceeded", "max_time")

            offered = [t for t in self.tools if not t.write and t.permitted and state.tool_errors.get(t.name, 0) < budget.max_tool_errors]
            folded = fold_results(state.results)
            call_started = self._now()
            try:
                response = self.model.complete(self.spec.build_messages(folded), [t.for_model() for t in offered], remaining)
            except ModelError as err:
                record(
                    {
                        "type": "model",
                        "promptVersion": self.spec.prompt_version,
                        "outcome": "error",
                        "errorCode": err.code,
                        "latencyMs": int(self._now() - call_started),
                    }
                )
                return finish("failed", "model_error", None, err.code)
            # A call cannot be aborted from here (the providers' own timeouts bound it), so the time budget is checked when it returns;
            # the JavaScript abandons the call at the deadline. Either way the late answer is discarded and the run ends on max_time.
            if self._now() - call_started >= remaining:
                return finish("budget_exceeded", "max_time")

            usage["steps"] += 1
            usage["tokensIn"] += int(response.usage.get("tokensIn") or 0)
            usage["tokensOut"] += int(response.usage.get("tokensOut") or 0)
            calls = response.tool_calls
            record(
                {
                    "type": "model",
                    "promptVersion": self.spec.prompt_version,
                    "provider": response.usage.get("provider"),
                    "model": response.usage.get("model"),
                    "tokensIn": int(response.usage.get("tokensIn") or 0),
                    "tokensOut": int(response.usage.get("tokensOut") or 0),
                    "latencyMs": response.usage["latencyMs"]
                    if response.usage.get("latencyMs") is not None
                    else int(self._now() - call_started),
                    "output": {
                        "kind": "tool_calls",
                        "toolCalls": [
                            {"name": c["name"], "args": redact_secrets({} if c.get("args") is None else c["args"])} for c in calls
                        ],
                    }
                    if calls
                    else {"kind": "reply", "preview": summarize(response.reply, 300)},
                }
            )

            if not calls:
                return finish("completed", "answered", response.reply)
            if len(calls) > budget.max_tool_calls_per_step:
                return finish("budget_exceeded", "max_tool_calls_per_step")

            for call in calls:
                state.results.append(self._handle_call(call, state, usage, record))

    # -- one requested tool call -------------------------------------------------------------------------------------------------

    def _handle_call(
        self, call: dict[str, Any], state: LoopState, usage: dict[str, int], record: Callable[[dict[str, Any]], None]
    ) -> dict[str, Any]:
        name = call["name"]
        args = call.get("args", UNDEFINED)
        tool = next((t for t in self.tools if t.name == name), None)
        key = f"{name}:{js_stringify({} if args is UNDEFINED or args is None else args)}"

        def refuse(code: str, message: str) -> dict[str, Any]:
            record({"type": "tool", "tool": name, "args": summarize(args), "outcome": "error", "errorCode": code})
            if tool and code not in NOT_COUNTED:
                state.tool_errors[tool.name] = state.tool_errors.get(tool.name, 0) + 1
            return {"tool": name, "ok": False, "error": {"code": code, "message": message}}

        if tool is None:
            return refuse("unknown_tool", "There is no such tool.")
        if not tool.permitted:
            return refuse("not_permitted", "You are not permitted to use this tool.")
        if state.tool_errors.get(tool.name, 0) >= self.budget.max_tool_errors:
            return refuse("tool_disabled", "This tool has failed too often in this run and is unavailable.")
        if tool.write:
            return refuse("tool_not_available", "This tool is not available in this run.")  # approval pauses arrive with checkpoint c2
        if key in state.calls:
            return refuse("duplicate_call", "You already called this tool with these arguments; use the earlier result.")

        state.calls.append(key)
        usage["toolCalls"] += 1
        outcome = self.executor.execute(name, None if args is UNDEFINED else args)
        record({"type": "tool", **outcome["trace"]})
        if not outcome["ok"]:
            state.tool_errors[tool.name] = state.tool_errors.get(tool.name, 0) + 1
            return {"tool": tool.name, "ok": False, "error": outcome["error"]}
        if outcome["trace"].get("flagged"):
            state.untrusted = True
        return {"tool": tool.name, "ok": True, "data": outcome["data"]}

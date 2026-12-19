"""Part of loop (split out to keep each file small; no behaviour change)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

from ai_service.capabilities.agent.redact import UNDEFINED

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

    def __init__(self, code: str, message: str | None = None) -> None:
        super().__init__(message or code)
        self.code = code
        self.message = message or code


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

    def validate(self, tool: str, args: Any) -> dict[str, Any]:
        """Checks a write call's arguments against the tool's input schema without running anything: ``{ok: True, args}`` (the parsed
        arguments) or ``{ok: False, issues: [{path: [...], message}]}``."""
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
    error_message: str | None = None
    pending: dict[str, Any] | None = None  # status awaiting_approval: the write the model asked for ({tool, args})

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


@dataclass
class Resume:
    """Where a run that Node continues after an approval picks up: the state (with the approved action's outcome already folded in), the
    usage so far, and the index of the next record step (Node wrote the approval and the write itself)."""

    state: LoopState
    usage: dict[str, int]
    step_index: int


@dataclass
class _Pause:
    tool: str
    args: Any


def _strip_undefined(step: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in step.items() if v is not None and v is not UNDEFINED}

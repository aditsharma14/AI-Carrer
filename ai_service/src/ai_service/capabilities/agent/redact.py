"""What may be written to an AgentRun trace; a port of backend/src/ai/runtime/redact.js. Values under secret-looking keys are masked and
token-shaped strings are masked wherever they appear."""

from __future__ import annotations

import json
import re
from typing import Any

from ai_service.capabilities.jsregex import ASCII_I, SP

SECRET_KEY = re.compile(
    r"(pass(word)?|secret|authorization|api[-_]?key|cookie|credential|(access|refresh|auth|bearer|session|id)[-_]?token|^token\Z)", ASCII_I
)
SECRET_VALUE = re.compile(
    rf"\b(Bearer{SP}+[A-Za-z0-9._~+/=-]{{8,}}|sk-[A-Za-z0-9_-]{{12,}}|gsk_[A-Za-z0-9]{{12,}}|hf_[A-Za-z0-9]{{12,}}"
    r"|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,})",
    re.ASCII,
)
MASK = "[redacted]"
MAX_DEPTH = 6


class _Undefined:
    """JavaScript's ``undefined``, for a call that arrived without ``args``."""

    def __repr__(self) -> str:
        return "UNDEFINED"


UNDEFINED = _Undefined()


def redact_secrets(value: Any, depth: int = 0) -> Any:
    if value is None or value is UNDEFINED:
        return value
    if isinstance(value, str):
        return SECRET_VALUE.sub(MASK, value)
    if isinstance(value, bool | int | float):
        return value
    if depth >= MAX_DEPTH:
        return "[truncated]"
    if isinstance(value, list):
        return [redact_secrets(item, depth + 1) for item in value]
    if isinstance(value, dict):
        return {key: MASK if SECRET_KEY.search(key) else redact_secrets(item, depth + 1) for key, item in value.items()}
    return value


def normalize_numbers(value: Any) -> Any:
    """JSON.stringify writes 1.0 as 1; make Python do the same."""
    if isinstance(value, float) and value.is_integer() and abs(value) < 1e21:
        return int(value)
    if isinstance(value, list):
        return [normalize_numbers(v) for v in value]
    if isinstance(value, dict):
        return {k: normalize_numbers(v) for k, v in value.items()}
    return value


def js_stringify(value: Any) -> str:
    """``JSON.stringify`` for JSON values (key order kept, no spaces, non-ASCII left as is)."""
    return json.dumps(normalize_numbers(value), separators=(",", ":"), ensure_ascii=False)


def _slice_units(text: str, limit: int) -> str:
    """``text.slice(0, limit)`` counted in UTF-16 code units, like JavaScript."""
    units = text.encode("utf-16-le", "surrogatepass")
    if len(units) // 2 <= limit:
        return text
    return units[: limit * 2].decode("utf-16-le", "replace")


def _length_units(text: str) -> int:
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def summarize(value: Any, max_chars: int = 400) -> str:
    """A short, redacted, single-string view of any value, for a trace line."""
    if value is UNDEFINED:
        text = ""
    elif isinstance(value, str):
        text = value
    else:
        try:
            text = js_stringify(redact_secrets(value))
        except (TypeError, ValueError):
            text = str(value)
    return f"{_slice_units(text, max_chars)}…" if _length_units(text) > max_chars else text

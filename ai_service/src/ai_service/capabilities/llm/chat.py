"""Open-model chat logic shared by every provider; a port of backend/src/ai/client/providers/openModelChat.js.

Providers only implement ``send`` (one HTTP call in their own wire format). Here: our prompt format to chat messages, a JSON
instruction, validation of the model's JSON against the prompt's output schema, one repair retry, and the agent envelope.

Validation differs from the JavaScript in one documented way: the JavaScript uses the prompt's Zod schema, this uses the JSON
Schema Node derives from it. Both strip unknown keys and neither coerces; Node re-validates with Zod before using the result, so Zod stays
the authority. The wording of the repair hint (``problem``) is not identical, and is the only part of the traces that differs."""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Callable
from typing import Any

from jsonschema import Draft202012Validator

from ai_service.capabilities.llm.errors import ProviderError

MAX_JSON_ATTEMPTS = 2
Send = Callable[..., dict[str, Any]]

# What JavaScript's String.prototype.trim removes (WhiteSpace and LineTerminator), which is not exactly Python's str.strip().
_JS_SPACE = "\t\n\v\f\r                  　﻿"


def js_trim(text: str) -> str:
    return text.strip(_JS_SPACE)


def normalize_messages(messages: list[dict[str, str]]) -> list[dict[str, str]]:
    """Leading system messages are instructions; any later system entry is data, sent as user content, so text can never gain authority."""
    system: list[str] = []
    out: list[dict[str, str]] = []
    for message in messages:
        if message["role"] == "system" and not out:
            system.append(message["content"])
            continue
        role = "assistant" if message["role"] == "assistant" else "user"
        out.append({"role": role, "content": str(message.get("content") or "")})
    if not out or out[0]["role"] != "user":
        raise ProviderError("bad_prompt")
    return [{"role": "system", "content": "\n\n".join(system)}, *out] if system else out


def to_strict_json_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """Every object closed (additionalProperties false) with all keys required, for strict constrained decoding."""
    out = copy.deepcopy(schema)
    out.pop("$schema", None)

    def tighten(node: Any) -> None:
        if isinstance(node, list):
            for item in node:
                tighten(item)
            return
        if not isinstance(node, dict):
            return
        if node.get("type") == "object" and node.get("properties"):
            node["additionalProperties"] = False
            node["required"] = list(node["properties"].keys())
        for value in list(node.values()):
            tighten(value)

    tighten(out)
    return out


def json_instruction(json_schema: dict[str, Any]) -> str:
    return "Respond with ONLY a single JSON object — no prose, no markdown code fences — that matches this JSON Schema:\n" + json.dumps(
        json_schema, separators=(",", ":"), ensure_ascii=False
    )


def with_json_instruction(messages: list[dict[str, str]], instruction: str) -> list[dict[str, str]]:
    if messages and messages[0]["role"] == "system":
        return [{"role": "system", "content": f"{messages[0]['content']}\n\n{instruction}"}, *messages[1:]]
    return [{"role": "system", "content": instruction}, *messages]


def _no_constant(name: str) -> Any:
    raise ValueError(name)  # JSON.parse rejects NaN and Infinity; Python's json accepts them by default


def _loads(text: str) -> Any:
    return json.loads(text, parse_constant=_no_constant)


_FENCE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)


def extract_json(text: str | None) -> Any:
    """Models often wrap JSON in ```json fences or add a sentence around it."""
    trimmed = js_trim(text or "")
    fenced = _FENCE.search(trimmed)
    candidate = js_trim(fenced.group(1)) if fenced else trimmed
    try:
        return _loads(candidate)
    except ValueError:
        start = candidate.find("{")
        end = candidate.rfind("}")
        if start != -1 and end > start:
            return _loads(candidate[start : end + 1])
        raise ValueError("response was not JSON") from None


def to_function_tools(tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for t in tools:
        fn: dict[str, Any] = {"name": t["name"]}
        if t.get("description") is not None:  # JSON.stringify drops an undefined description
            fn["description"] = t["description"]
        fn["parameters"] = t.get("parameters") or {"type": "object", "properties": {}, "required": []}
        out.append({"type": "function", "function": fn})
    return out


# --- validation -----------------------------------------------------------------------------------------------------


def _loosen(node: Any) -> Any:
    """Zod strips unknown keys rather than rejecting them; drop additionalProperties so the same holds here."""
    if isinstance(node, dict):
        return {k: _loosen(v) for k, v in node.items() if k != "additionalProperties"}
    if isinstance(node, list):
        return [_loosen(v) for v in node]
    return node


def _prune(schema: dict[str, Any], value: Any) -> Any:
    """Drop keys the schema does not name, like Zod's default object parsing."""
    if isinstance(value, dict):
        props = schema.get("properties")
        if isinstance(props, dict):
            return {k: _prune(props[k], v) for k, v in value.items() if k in props}
        for branch in schema.get("anyOf", []):
            if isinstance(branch, dict) and Draft202012Validator(branch).is_valid(value) and isinstance(branch.get("properties"), dict):
                return _prune(branch, value)
        return value
    if isinstance(value, list):
        items = schema.get("items")
        return [_prune(items, v) for v in value] if isinstance(items, dict) else value
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return value


_HINTS = {
    "type": "wrong type",
    "required": "missing required property",
    "enum": "not one of the allowed values",
    "anyOf": "no allowed shape matches",
}


def validate_output(schema: dict[str, Any], value: Any) -> tuple[bool, Any]:
    """(True, pruned value) or (False, a short hint). The hint names locations and rules, never the offending value."""
    loose = _loosen(schema)
    errors = sorted(Draft202012Validator(loose).iter_errors(value), key=lambda e: [str(p) for p in e.absolute_path])
    if not errors:
        return True, _prune(loose, value)
    parts = [f"{'.'.join(str(p) for p in e.absolute_path) or '(root)'}: {_HINTS.get(str(e.validator), 'invalid')}" for e in errors[:5]]
    return False, "; ".join(parts)


# --- the chat loop ----------------------------------------------------------------------------------------------------


def run_chat(
    send: Send,
    messages: list[dict[str, str]],
    schema: dict[str, Any] | None,
    structured: bool = False,
    tools: list[dict[str, Any]] | None = None,
    agent: bool = False,
) -> dict[str, Any]:
    chat_messages = normalize_messages(messages)
    json_schema = to_strict_json_schema(schema) if structured and schema is not None else None
    if json_schema is not None:
        chat_messages = with_json_instruction(chat_messages, json_instruction(json_schema))

    function_tools = to_function_tools(tools or [])
    tokens_in = 0
    tokens_out = 0

    for attempt in range(1, MAX_JSON_ATTEMPTS + 1):
        result = send(messages=chat_messages, tools=function_tools, json_schema=json_schema if not function_tools else None)
        tokens_in += result.get("tokensIn") or 0
        tokens_out += result.get("tokensOut") or 0

        if result.get("toolCall") and agent:
            return {
                "content": {"reply": None, "toolCall": result["toolCall"]},
                "tokensIn": tokens_in,
                "tokensOut": tokens_out,
                "attempts": attempt,
            }
        if result.get("finishReason") == "length":
            raise ProviderError("max_tokens")

        text = js_trim(result.get("text") or "")

        if not structured:
            if not text:
                raise ProviderError("bad_output")
            content: Any = {"reply": text, "toolCall": None} if agent else text
            return {"content": content, "tokensIn": tokens_in, "tokensOut": tokens_out, "attempts": attempt}

        try:
            ok, checked = validate_output(schema or {}, extract_json(text))
        except ValueError as exc:
            ok, checked = False, str(exc) if str(exc) == "response was not JSON" else "response was not valid JSON"
        if ok:
            content = {"reply": checked, "toolCall": None} if agent else checked
            return {"content": content, "tokensIn": tokens_in, "tokensOut": tokens_out, "attempts": attempt}

        if attempt == MAX_JSON_ATTEMPTS:
            raise ProviderError("bad_output")

        # Repair turn: show the model its own output and what was wrong with it.
        chat_messages = [
            *chat_messages,
            {"role": "assistant", "content": text or "(empty)"},
            {"role": "user", "content": f"That response was invalid ({checked}). Reply with ONLY the corrected JSON object."},
        ]

    raise ProviderError("bad_output")

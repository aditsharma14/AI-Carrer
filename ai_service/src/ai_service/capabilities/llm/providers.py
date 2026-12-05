"""One HTTP call per provider, in its own wire format; ports of openaiCompatibleProvider.js (Groq, Hugging Face) and ollamaProvider.js.

Plain HTTP with httpx. No provider SDK that wraps the openai or anthropic packages is used (a CI check enforces it)."""

from __future__ import annotations

import json
from typing import Any

import httpx

from ai_service.capabilities.llm.config import ProviderConfig
from ai_service.capabilities.llm.errors import ProviderError


def post_json(http: httpx.Client, url: str, *, headers: dict[str, str], body: dict[str, Any], timeout_ms: int) -> Any:
    """POST JSON; map failures to the provider error codes. Nothing from the response body is kept in an error."""
    try:
        response = http.post(
            url,
            content=json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json", **headers},
            timeout=timeout_ms / 1000,
        )
    except httpx.TimeoutException as exc:
        raise ProviderError("timeout") from exc
    except (httpx.HTTPError, OSError) as exc:
        raise ProviderError("unreachable") from exc

    if not response.is_success:
        code = "rate_limited" if response.status_code == 429 else "auth" if response.status_code in (401, 403) else "http_error"
        raise ProviderError(code, status=response.status_code)
    try:
        return response.json()
    except ValueError as exc:
        raise ProviderError("bad_output") from exc


def _openai_send(
    config: ProviderConfig, http: httpx.Client, messages: list[dict[str, str]], tools: list[dict[str, Any]], json_schema: Any
) -> dict[str, Any]:
    if not config.api_key:
        raise ProviderError("auth")  # the key is configured on this service, never in a request

    body: dict[str, Any] = {"model": config.model, "messages": messages, "max_tokens": config.max_tokens, "temperature": 0.2}
    if tools:
        body["tools"] = tools
        body["tool_choice"] = "auto"
    if json_schema and config.json_mode == "json_schema":
        body["response_format"] = {"type": "json_schema", "json_schema": {"name": "output", "strict": True, "schema": json_schema}}
    elif json_schema and config.json_mode == "json_object":
        body["response_format"] = {"type": "json_object"}

    data = post_json(
        http,
        f"{config.base_url}/chat/completions",
        headers={"Authorization": f"Bearer {config.api_key}"},
        body=body,
        timeout_ms=config.timeout_ms,
    )
    choices = data.get("choices") if isinstance(data, dict) else None
    if not choices:
        raise ProviderError("bad_output")
    choice = choices[0]
    message = choice.get("message") or {}

    tool_call = None
    calls = message.get("tool_calls") or []
    if calls:
        fn = calls[0].get("function") or {}
        raw = fn.get("arguments")
        try:
            args = json.loads(raw) if raw else {}  # OpenAI-format tool arguments are a JSON *string*
        except ValueError:
            args = {}
        tool_call = {"name": fn.get("name"), "args": args}

    usage = data.get("usage") or {}
    content = message.get("content")
    return {
        "text": content if isinstance(content, str) else "",
        "toolCall": tool_call,
        "finishReason": choice.get("finish_reason"),
        "tokensIn": usage.get("prompt_tokens") or 0,
        "tokensOut": usage.get("completion_tokens") or 0,
    }


def _ollama_send(
    config: ProviderConfig, http: httpx.Client, messages: list[dict[str, str]], tools: list[dict[str, Any]], json_schema: Any
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "model": config.model,
        "messages": messages,
        "stream": False,
        "options": {"num_predict": config.max_tokens, "temperature": 0.2},
    }
    if tools:
        body["tools"] = tools
    if json_schema:
        body["format"] = json_schema

    try:
        data = post_json(http, f"{config.base_url}/api/chat", headers={}, body=body, timeout_ms=config.timeout_ms)
    except ProviderError as err:
        if err.status == 404:
            raise ProviderError("model_missing", status=404) from err  # the model was never pulled
        raise
    message = data.get("message") or {}
    calls = message.get("tool_calls") or []
    tool_call = None
    if calls:
        fn = calls[0].get("function") or {}
        tool_call = {"name": fn.get("name"), "args": fn.get("arguments") or {}}  # Ollama arguments are already an object
    content = message.get("content")
    return {
        "text": content if isinstance(content, str) else "",
        "toolCall": tool_call,
        "finishReason": data.get("done_reason"),
        "tokensIn": data.get("prompt_eval_count") or 0,
        "tokensOut": data.get("eval_count") or 0,
    }


def make_send(config: ProviderConfig, http: httpx.Client) -> Any:
    wire = _ollama_send if config.wire == "ollama" else _openai_send

    def send(*, messages: list[dict[str, str]], tools: list[dict[str, Any]], json_schema: Any) -> dict[str, Any]:
        return wire(config, http, messages, tools, json_schema)

    return send

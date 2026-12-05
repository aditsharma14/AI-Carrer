"""The tool executor that calls back into Node (ADR 0013, decision 7): the ONE way the service reaches tenant data.

Node mints a short-lived token for the run and hands it over with the request; this executor presents it, with the service's HMAC, on
every call. What it sends is the run id, the tool, its arguments and a mode, and nothing else: no tenant id, no user id, no role. Node
takes those from the token and its own membership lookup, so nothing the service (or the model behind it) says can change whose data is
read.

Any answer other than a well-formed 200 means the tool layer is unavailable or refused the run. That is not a tool error the model should
see: it aborts the run (:class:`CallbackError`) and Node finishes it on its own JavaScript loop. The token, the arguments and the results
are never logged and never appear in an error message."""

from __future__ import annotations

import json
from typing import Any

import httpx

from ai_service.service import auth

PATH = "/internal/agent-tools/execute"


class CallbackError(Exception):
    """The call-back failed. ``reason`` is one of a few fixed words (never a body or a message from Node)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class CallbackExecutor:
    def __init__(
        self,
        http: httpx.Client,
        base_url: str,
        secret: str,
        run_id: str,
        token: str,
        request_id: str | None = None,
        timeout_ms: int = 30000,
    ) -> None:
        self.http = http
        self.url = f"{base_url.rstrip('/')}{PATH}"
        self.secret = secret
        self.run_id = run_id
        self.token = token
        self.request_id = request_id
        self.timeout_ms = timeout_ms

    def _post(self, mode: str, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        body = json.dumps(
            {"runId": self.run_id, "tool": tool, "args": args, "mode": mode}, separators=(",", ":"), ensure_ascii=False
        ).encode()
        headers = {
            "Content-Type": "application/json",
            auth.HEADER: auth.sign(self.secret, "POST", PATH, body),
            "X-Agent-Run-Token": self.token,
            **({"X-Request-Id": self.request_id} if self.request_id else {}),
        }
        try:
            response = self.http.post(self.url, content=body, headers=headers, timeout=self.timeout_ms / 1000)
        except httpx.TimeoutException as exc:
            raise CallbackError("timeout") from exc
        except (httpx.HTTPError, OSError) as exc:
            raise CallbackError("unreachable") from exc
        if response.status_code != 200:
            raise CallbackError("refused" if response.status_code in (401, 403, 404, 409) else "error")
        try:
            parsed = response.json()
        except ValueError as exc:
            raise CallbackError("bad_response") from exc
        if not isinstance(parsed, dict) or not isinstance(parsed.get("ok"), bool):
            raise CallbackError("bad_response")
        return parsed

    def execute(self, tool: str, args: Any) -> dict[str, Any]:
        if args is not None and not isinstance(
            args, dict
        ):  # a model that sent a list or a string as arguments: the tool's own input check says so
            return {
                "ok": False,
                "error": {
                    "code": "invalid_arguments",
                    "message": "The arguments did not match the tool's input: (root): expected an object",
                },
                "trace": {"tool": tool, "args": "", "attempts": 0, "outcome": "error", "errorCode": "invalid_arguments"},
            }
        answer = self._post("execute", tool, args or {})
        if (
            not isinstance(answer.get("trace"), dict)
            or (answer["ok"] and "data" not in answer)
            or (not answer["ok"] and not isinstance(answer.get("error"), dict))
        ):
            raise CallbackError("bad_response")
        return answer

    def validate(self, tool: str, args: Any) -> dict[str, Any]:
        if not isinstance(args, dict):
            return {"ok": False, "issues": [{"path": [], "message": "expected an object"}]}
        answer = self._post("validate", tool, args)
        if (answer["ok"] and not isinstance(answer.get("args"), dict)) or (not answer["ok"] and not isinstance(answer.get("issues"), list)):
            raise CallbackError("bad_response")
        return answer

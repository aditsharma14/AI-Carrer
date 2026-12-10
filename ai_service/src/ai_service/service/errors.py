"""One error shape for every failure: ``{"error": {"code", "message", "requestId", "details"?}}``.

Validation details carry the field location and the error type only, never the offending value, because that value
is resume or message text and must not reach a response body that gets logged, nor a log.
"""

from __future__ import annotations

from typing import Any

from flask import Flask, Response, g, jsonify
from pydantic import ValidationError
from werkzeug.exceptions import HTTPException


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: Any = None) -> None:
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message
        self.details = details


def error_response(status: int, code: str, message: str, details: Any = None) -> tuple[Response, int]:
    body: dict[str, Any] = {"code": code, "message": message, "requestId": getattr(g, "request_id", None)}
    if details is not None:
        body["details"] = details
    return jsonify({"error": body}), status


def safe_validation_details(exc: ValidationError) -> list[dict[str, Any]]:
    return [
        {"loc": [str(p) for p in e["loc"]], "type": e["type"]}
        for e in exc.errors(include_input=False, include_url=False, include_context=False)
    ]


_HTTP_CODES = {400: "bad_request", 404: "not_found", 405: "method_not_allowed", 413: "payload_too_large", 415: "unsupported_media_type"}


def register(app: Flask) -> None:
    @app.errorhandler(ApiError)
    def _api(exc: ApiError) -> tuple[Response, int]:
        return error_response(exc.status, exc.code, exc.message, exc.details)

    @app.errorhandler(ValidationError)
    def _validation(exc: ValidationError) -> tuple[Response, int]:
        return error_response(422, "validation_failed", "The request does not match the contract.", safe_validation_details(exc))

    @app.errorhandler(HTTPException)
    def _http(exc: HTTPException) -> tuple[Response, int]:
        status = exc.code or 500
        return error_response(status, _HTTP_CODES.get(status, "http_error"), exc.name)

    @app.errorhandler(RecursionError)
    def _too_deep(exc: RecursionError) -> tuple[Response, int]:
        # A body nested thousands of levels deep (found by tests/service/test_fuzz.py): the client's fault, not an internal error.
        return error_response(400, "bad_request", "The request body is nested too deeply.")

    @app.errorhandler(Exception)
    def _unexpected(exc: Exception) -> tuple[Response, int]:
        # The exception text can quote the input, so it is not logged here; the type and the request id are enough to find it.
        app.logger.error("unhandled_exception", extra={"fields": {"errorType": type(exc).__name__}})
        return error_response(500, "internal_error", "Internal error.")

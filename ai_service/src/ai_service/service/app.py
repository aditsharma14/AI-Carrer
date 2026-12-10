"""Flask app factory: request id, HMAC auth, size limit, structured logs, one error shape, a blueprint per capability."""

from __future__ import annotations

import re
import time
import uuid
from collections.abc import Callable
from typing import Any

import httpx
from flask import Flask, Response, g, request

from ai_service.capabilities.embeddings import make_embedder
from ai_service.capabilities.llm.chain import DEADLINE_AT_MS, LlmChain
from ai_service.service import auth, errors, logs
from ai_service.service.blueprints import agent, coach, embed, health, llm, match, resume, retrieval
from ai_service.service.config import Settings

OPEN_PATHS = {"/health", "/ready"}
_REQUEST_ID = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_MAX_DEADLINE_MS = 600_000


def create_app(
    settings: Settings | None = None,
    *,
    http: httpx.Client | None = None,
    now_ms: Callable[[], float] | None = None,
    callback_http: httpx.Client | None = None,
) -> Flask:
    """``http``, ``callback_http`` and ``now_ms`` are test injection points (scripted transports, fake clock); production uses defaults."""
    cfg = settings or Settings.from_env()
    app = Flask("ai_service")
    app.config["SETTINGS"] = cfg
    app.config["EMBEDDER"] = make_embedder(cfg.embedding_backend)  # constructing it loads nothing: the model loads on first use
    app.config["MAX_CONTENT_LENGTH"] = cfg.max_body_bytes  # Werkzeug answers 413 before the body is buffered past the limit
    logs.configure(app.logger, cfg.log_level)

    def observe(event: str, fields: dict[str, Any]) -> None:  # provider names and error codes only, never text
        app.logger.warning(f"llm.{event}", extra={"fields": {"requestId": g.get("request_id"), **fields}})

    app.config["CALLBACK_HTTP"] = (
        callback_http or httpx.Client()
    )  # the agent tools' call-back into Node, kept apart from the providers' client
    clock = now_ms or (lambda: time.monotonic() * 1000)
    app.config["LLM"] = LlmChain(cfg.llm, http or httpx.Client(), clock, observe)
    errors.register(app)

    @app.before_request
    def _begin() -> Response | None:
        incoming = request.headers.get("X-Request-Id", "")
        g.request_id = incoming if _REQUEST_ID.match(incoming) else uuid.uuid4().hex  # propagated from Node, never trusted blindly
        g.started = time.perf_counter()
        raw = request.headers.get("X-Deadline-Ms", "")
        if raw.isdigit() and 0 < int(raw) <= _MAX_DEADLINE_MS:  # a malformed or absurd header is ignored, never trusted
            g.deadline_token = DEADLINE_AT_MS.set(clock() + int(raw))
        if request.path in OPEN_PATHS:
            return None
        header = request.headers.get(auth.HEADER)
        if auth.parse_header(header) is None:  # refuse before reading the body
            raise errors.ApiError(401, "unauthorized", "Missing or malformed service credentials.")
        if not auth.verify(cfg.secret, request.method, request.path, request.get_data(), header or "", cfg.skew_seconds):
            raise errors.ApiError(401, "unauthorized", "Invalid service credentials.")
        return None

    @app.teardown_request
    def _release_deadline(_exc: BaseException | None) -> None:
        token = g.pop("deadline_token", None)
        if token is not None:
            DEADLINE_AT_MS.reset(token)

    @app.after_request
    def _end(response: Response) -> Response:
        response.headers["X-Request-Id"] = g.get("request_id", "")
        started = g.get("started")
        app.logger.info(
            "request",
            extra={
                "fields": {
                    "requestId": g.get("request_id"),
                    "method": request.method,
                    "route": request.url_rule.rule if request.url_rule else "unmatched",  # the pattern, never the raw URL
                    "status": response.status_code,
                    "durationMs": round((time.perf_counter() - started) * 1000, 2) if started else None,
                }
            },
        )
        return response

    app.register_blueprint(health.bp)
    app.register_blueprint(match.bp)
    app.register_blueprint(retrieval.bp)
    app.register_blueprint(embed.bp)
    app.register_blueprint(llm.bp)
    app.register_blueprint(resume.bp)
    app.register_blueprint(coach.bp)
    app.register_blueprint(agent.bp)
    return app


def create_wsgi_app() -> Flask:
    """Entry point for gunicorn: ``gunicorn 'ai_service.service.app:create_wsgi_app()'``."""
    return create_app()

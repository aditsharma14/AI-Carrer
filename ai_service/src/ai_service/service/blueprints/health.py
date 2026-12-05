"""Liveness and readiness. Both are open: they leak nothing and an orchestrator must reach them without the secret."""

from __future__ import annotations

from flask import Blueprint, Response, current_app, jsonify

from ai_service.service.config import Settings

bp = Blueprint("health", __name__)


@bp.get("/health")
def health() -> Response:
    return jsonify({"status": "ok"})


@bp.get("/ready")
def ready() -> tuple[Response, int]:
    settings: Settings = current_app.config["SETTINGS"]
    ok = bool(settings.secret)  # without a secret every call would be refused, so the instance is not ready to serve
    body = {"status": "ready" if ok else "not_ready", "version": settings.service_version, "capabilities": list(settings.capabilities)}
    if not ok:
        body["reason"] = "AI_SERVICE_SECRET is not set"
    return jsonify(body), 200 if ok else 503

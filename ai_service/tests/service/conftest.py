from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from flask import Flask
from flask.testing import FlaskClient

from ai_service.service import auth
from ai_service.service.app import create_app
from ai_service.service.config import Settings

SECRET = "test-secret-not-a-real-one"
CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"


def load_schema(name: str) -> dict[str, Any]:
    loaded: dict[str, Any] = json.loads((CONTRACTS / name).read_text(encoding="utf8"))
    return loaded


@pytest.fixture
def app() -> Flask:
    return create_app(Settings(secret=SECRET, max_body_bytes=20_000, log_level="DEBUG"))


@pytest.fixture
def client(app: Flask) -> FlaskClient:
    return app.test_client()


@pytest.fixture
def post(client: FlaskClient) -> Callable[..., Any]:
    def _post(
        path: str, payload: Any = None, *, raw: bytes | None = None, secret: str = SECRET, headers: dict[str, str] | None = None
    ) -> Any:
        body = raw if raw is not None else json.dumps(payload).encode()
        h = {"Content-Type": "application/json", auth.HEADER: auth.sign(secret, "POST", path, body)}
        h.update(headers or {})
        return client.post(path, data=body, headers=h)

    return _post

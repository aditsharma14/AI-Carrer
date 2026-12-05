from __future__ import annotations

import subprocess
import sys

import pytest
from tests.service.conftest import SECRET
from tests.service.test_no_text_in_logs import MARKER, attach

from ai_service.capabilities.embeddings import make_embedder, stub


def test_embed_returns_the_stub_vectors_by_default(post):
    r = post("/v1/embed", {"texts": ["node.js developer", "x"], "inputType": "query"})
    assert r.status_code == 200
    body = r.get_json()
    assert body["model"] == "stub" and body["dimensions"] == 64
    assert body["vectors"] == [stub.embed("node.js developer"), stub.embed("x")]


def test_embed_limits():
    import json

    from ai_service.service import auth
    from ai_service.service.app import create_app
    from ai_service.service.config import Settings

    client = create_app(Settings(secret=SECRET, max_body_bytes=5_000_000)).test_client()

    def post(payload):
        body = json.dumps(payload).encode()
        return client.post(
            "/v1/embed", data=body, headers={"Content-Type": "application/json", auth.HEADER: auth.sign(SECRET, "POST", "/v1/embed", body)}
        )

    assert post({"texts": []}).status_code == 422
    assert post({"texts": ["x"] * 65}).status_code == 422
    assert post({"texts": ["x" * 20_001]}).status_code == 422
    assert post({"texts": ["y" * 20_000] * 11}).status_code == 422  # each text is within its limit, 220 000 characters together is not
    assert post({"texts": ["y" * 20_000] * 10}).status_code == 200  # 200 000 characters is the limit
    assert post({"texts": ["x"] * 64}).status_code == 200


def test_embed_logs_and_errors_carry_no_text(app, post):
    cap = attach(app)
    post("/v1/embed", {"texts": [MARKER]})
    post("/v1/embed", {"texts": [MARKER, 5]})
    assert cap.lines and all(MARKER not in line for line in cap.lines)


def test_ready_reports_the_backend_without_loading_a_model(client):
    body = client.get("/ready").get_json()
    assert body["embedding"] == {"backend": "stub", "model": "stub", "loaded": True}


def test_the_onnx_backend_is_lazy_importing_nothing_until_used():
    code = (
        "import sys\n"
        "from ai_service.capabilities.embeddings import make_embedder\n"
        "e = make_embedder('onnx')\n"
        "assert not e.loaded\n"
        "assert 'onnxruntime' not in sys.modules and 'tokenizers' not in sys.modules\n"
        "from ai_service.service.app import create_app\n"
        "from ai_service.service.config import Settings\n"
        "create_app(Settings(secret='s', embedding_backend='onnx')).test_client().get('/ready')\n"
        "assert 'onnxruntime' not in sys.modules\n"
    )
    subprocess.run([sys.executable, "-c", code], check=True)


def test_unknown_backend_is_refused():
    with pytest.raises(ValueError):
        make_embedder("torch")


@pytest.mark.onnx
@pytest.mark.skipif(
    __import__("os").environ.get("AI_SERVICE_TEST_ONNX") != "1", reason="downloads the real model; set AI_SERVICE_TEST_ONNX=1"
)
def test_the_real_onnx_model_embeds_with_meaning():
    import math

    e = make_embedder("onnx")
    v = e.embed_many(
        [
            "a backend developer who writes node.js apis",
            "software engineer building server side javascript",
            "a pastry chef who bakes bread",
        ]
    )
    assert len(v) == 3 and len(v[0]) == 384
    assert all(abs(math.sqrt(sum(x * x for x in row)) - 1) < 1e-5 for row in v)
    dot = lambda a, b: sum(x * y for x, y in zip(a, b, strict=True))  # noqa: E731
    assert dot(v[0], v[1]) > dot(v[0], v[2]) + 0.2  # related texts are closer than unrelated ones
    assert e.embed_many(["same text"]) == e.embed_many(["same text"])  # deterministic

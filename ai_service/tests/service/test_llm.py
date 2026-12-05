"""POST /v1/llm/complete: the endpoint, the contract, and what must never leak (provider keys, request text)."""

from __future__ import annotations

import json
import logging
from typing import Any

import jsonschema
import pytest
from tests.llm_support import FakeClock, ScriptedProviders, fail, ok_chat
from tests.service.conftest import SECRET, load_schema

from ai_service.capabilities.llm.config import LlmSettings
from ai_service.service import auth
from ai_service.service.app import create_app
from ai_service.service.config import Settings
from ai_service.service.logs import JsonFormatter

KEY = "gsk_FAKE_provider_key_must_never_leak_0123456789"
HF = "hf_FAKE_token_must_never_leak_0123456789"
MARKER = "SECRET-RESUME-TEXT-7f3a"
ENV = {
    "AI_PROVIDER": "groq",
    "GROQ_API_KEY": KEY,
    "HF_TOKEN": HF,
    "GROQ_BASE_URL": "http://groq.test/v1",
    "HF_BASE_URL": "http://hf.test/v1",
    "OLLAMA_BASE_URL": "http://ollama.test:11434",
    "AI_BREAKER_THRESHOLD": "2",
    "AI_BREAKER_COOLDOWN_MS": "1000",
    "AI_TIMEOUT_MS": "5000",
}
SCHEMA = {"type": "object", "properties": {"questions": {"type": "array", "items": {"type": "string"}}}, "required": ["questions"]}
GOOD = json.dumps({"questions": ["Q1"]})
REQ = {
    "promptVersion": "interviewGenerator.v1",
    "messages": [{"role": "system", "content": "Be brief."}, {"role": "user", "content": f"Resume: {MARKER}"}],
    "chain": ["groq", "huggingface"],
    "structured": True,
    "schema": SCHEMA,
}


class Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(self.format(record))


@pytest.fixture
def rig():
    providers, clock = ScriptedProviders(), FakeClock()
    app = create_app(Settings(secret=SECRET, log_level="DEBUG", llm=LlmSettings.from_env(ENV)), http=providers.client, now_ms=clock)
    cap = Capture()
    cap.setFormatter(JsonFormatter())
    watched = [
        app.logger,
        logging.getLogger(),
        logging.getLogger("httpx"),
        logging.getLogger("httpcore"),
    ]  # every logger a request could reach
    levels = [lg.level for lg in watched]
    for lg in watched:
        lg.addHandler(cap)
        lg.setLevel(logging.DEBUG)
    client = app.test_client()

    def post(payload: Any, path: str = "/v1/llm/complete") -> Any:
        body = json.dumps(payload).encode()
        return client.post(
            path, data=body, headers={"Content-Type": "application/json", auth.HEADER: auth.sign(SECRET, "POST", path, body)}
        )

    yield post, providers, clock, cap
    for lg, level in zip(watched, levels, strict=True):
        lg.removeHandler(cap)
        lg.setLevel(level)


def test_served_by_the_first_provider_and_the_answer_matches_the_contract(rig):
    post, providers, _, _ = rig
    providers.load([ok_chat(GOOD)])
    r = post(REQ)
    assert r.status_code == 200
    body = r.get_json()
    jsonschema.validate(body, load_schema("llm.complete.response.schema.json"))
    assert body["ok"] is True and body["provider"] == "groq" and body["content"] == {"questions": ["Q1"]}
    assert body["tried"] == [{"provider": "groq", "outcome": "served"}]


def test_provider_failure_then_fallback_is_reported_in_tried(rig):
    post, providers, _, _ = rig
    providers.load([fail(500), ok_chat(GOOD)])
    body = post(REQ).get_json()
    assert body["provider"] == "huggingface"
    assert body["tried"] == [{"provider": "groq", "outcome": "http_error"}, {"provider": "huggingface", "outcome": "served"}]


def test_every_provider_down_is_a_normal_answer_not_a_server_error(rig):
    post, providers, _, _ = rig
    providers.load([fail(500), fail(503)])
    r = post(REQ)
    assert r.status_code == 200
    body = r.get_json()
    jsonschema.validate(body, load_schema("llm.complete.response.schema.json"))
    assert body["ok"] is False and body["terminal"] is False
    assert body["error"] == {"code": "http_error", "provider": "huggingface", "message": "The provider answered with an error status."}


def test_a_timeout_uses_the_configured_provider_timeout_and_moves_on(rig):
    post, providers, _, _ = rig
    providers.load([{"throw": "timeout"}, ok_chat(GOOD)])
    body = post(REQ).get_json()
    assert body["tried"][0] == {"provider": "groq", "outcome": "timeout"}
    assert providers.calls[0]["timeout"]["read"] == 5.0  # AI_TIMEOUT_MS=5000, as the JavaScript's AbortSignal.timeout(timeoutMs)


def test_the_breaker_opens_then_half_opens_on_a_fake_clock_through_the_endpoint(rig):
    post, providers, clock, _ = rig
    for _ in range(2):
        providers.load([fail(500), ok_chat(GOOD)])
        post(REQ)
    providers.load([ok_chat(GOOD)])
    assert post(REQ).get_json()["tried"] == [
        {"provider": "groq", "outcome": "breaker_open"},
        {"provider": "huggingface", "outcome": "served"},
    ]
    assert len(providers.calls) == 1  # groq was not called

    clock.advance(1000)  # exactly the cooldown: one trial goes through
    providers.load([ok_chat(GOOD)])
    assert post(REQ).get_json()["provider"] == "groq"


def test_all_breakers_open_answers_unavailable_without_any_call(rig):
    post, providers, _, _ = rig
    one = {**REQ, "chain": ["groq"]}
    for _ in range(2):
        providers.load([fail(500)])
        post(one)
    providers.load([])
    body = post(one).get_json()
    assert body["error"]["code"] == "unavailable" and providers.calls == []


def test_a_malformed_prompt_is_terminal_so_node_does_not_retry_elsewhere(rig):
    post, providers, _, _ = rig
    body = post({**REQ, "messages": [{"role": "assistant", "content": "hi"}]}).get_json()
    assert body["ok"] is False and body["terminal"] is True and body["error"]["code"] == "bad_prompt"
    assert providers.calls == []


@pytest.mark.parametrize(
    "bad",
    [
        {**REQ, "chain": ["stub"]},
        {**REQ, "chain": ["groq", "groq"]},
        {**REQ, "chain": []},
        {**REQ, "structured": True, "schema": None},
        {**REQ, "apiKey": "x"},
        {**REQ, "messages": []},
    ],
)
def test_requests_that_break_the_contract_are_refused_before_any_provider_call(rig, bad):
    post, providers, _, _ = rig
    assert post(bad).status_code == 422
    assert providers.calls == []


# ---- security: provider keys and request text -----------------------------------------------------------------------


def test_the_provider_key_is_sent_to_the_provider_only(rig):
    post, providers, _, _ = rig
    providers.load([ok_chat(GOOD)])
    post(REQ)
    assert providers.calls[0]["authorization"] == f"Bearer {KEY}"  # it did reach the provider...
    assert KEY not in json.dumps(providers.calls[0]["body"])  # ...and only in the header


def _everything_a_caller_or_operator_could_see(r: Any, cap: Capture) -> str:
    return r.get_data(as_text=True) + "\n".join(cap.lines) + json.dumps(dict(r.headers))


def test_api_keys_appear_in_no_response_error_or_log_on_success_and_on_every_failure(rig):
    post, providers, clock, cap = rig
    scripts: list[list[dict[str, Any]]] = [
        [ok_chat(GOOD)],
        [fail(401), ok_chat(GOOD)],
        [fail(429), fail(500)],
        [{"throw": "timeout"}, {"throw": "unreachable"}],
        [ok_chat("not json"), ok_chat("still not json"), ok_chat(GOOD)],
    ]
    for script in scripts:
        providers.load(script)
        clock.advance(10_000)  # let breakers recover between cases
        r = post(REQ)
        seen = _everything_a_caller_or_operator_could_see(r, cap)
        assert KEY not in seen and HF not in seen and "Bearer" not in seen
        assert "gsk_" not in seen and "hf_FAKE" not in seen


def test_a_missing_key_is_an_auth_failure_that_names_neither_the_key_nor_its_variable(rig):
    post, providers, _, cap = rig
    app_env = {**ENV, "GROQ_API_KEY": ""}
    from ai_service.capabilities.llm.chain import LlmChain

    app = create_app(Settings(secret=SECRET, llm=LlmSettings.from_env(app_env)), http=providers.client)
    assert isinstance(app.config["LLM"], LlmChain)
    body = json.dumps({**REQ, "chain": ["groq"]}).encode()
    r = app.test_client().post(
        "/v1/llm/complete",
        data=body,
        headers={"Content-Type": "application/json", auth.HEADER: auth.sign(SECRET, "POST", "/v1/llm/complete", body)},
    )
    out = r.get_json()
    assert out["error"]["code"] == "auth" and providers.calls == []
    assert "GROQ_API_KEY" not in r.get_data(as_text=True)


def test_a_provider_error_body_that_quotes_the_prompt_never_reaches_the_response_or_the_logs(rig):
    post, providers, _, cap = rig
    providers.load([fail(500), fail(500)])  # the scripted error body contains SECRET-RESUME-TEXT
    r = post(REQ)
    seen = _everything_a_caller_or_operator_could_see(r, cap)
    assert "SECRET-RESUME-TEXT" not in seen and MARKER not in seen


def test_request_text_and_model_output_are_not_logged_on_any_path(rig):
    post, providers, clock, cap = rig
    for script in (
        [ok_chat(GOOD)],
        [fail(500), fail(500)],
        [ok_chat(f"model said {MARKER}"), ok_chat(f"and again {MARKER}"), ok_chat(GOOD)],
    ):
        providers.load(script)
        clock.advance(10_000)
        r = post({**REQ, "messages": [{"role": "user", "content": f"resume {MARKER}"}]})
        assert (
            MARKER not in r.get_data(as_text=True) or r.get_json().get("ok") is True
        )  # a served answer may legitimately contain model text
    assert cap.lines, "something was logged"
    assert all(MARKER not in line for line in cap.lines)


def test_a_request_that_fails_validation_logs_and_returns_no_text(rig):
    post, _, _, cap = rig
    r = post({**REQ, "chain": ["stub"], "messages": [{"role": "user", "content": MARKER}]})
    assert r.status_code == 422
    assert MARKER not in r.get_data(as_text=True)
    assert all(MARKER not in line for line in cap.lines)


def test_the_endpoint_needs_the_service_signature(rig):
    _, _, _, _ = rig
    app = create_app(Settings(secret=SECRET, llm=LlmSettings.from_env(ENV)))
    assert app.test_client().post("/v1/llm/complete", json=REQ).status_code == 401


def test_the_service_never_echoes_its_own_provider_configuration(rig):
    post, providers, _, _ = rig
    providers.load([ok_chat(GOOD)])
    assert "groq.test" not in post(REQ).get_data(as_text=True)  # base URLs are configuration, not part of an answer

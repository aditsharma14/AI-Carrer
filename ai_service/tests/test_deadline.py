"""Request deadline (C1): the service stops starting provider attempts once the caller's X-Deadline-Ms has passed."""

from __future__ import annotations

import json
from typing import Any

import httpx
from tests.llm_support import FakeClock, ScriptedProviders, fail, make_chain, ok_chat

from ai_service.capabilities.llm.chain import DEADLINE_AT_MS
from ai_service.capabilities.llm.config import LlmSettings
from ai_service.service import auth
from ai_service.service.app import create_app
from ai_service.service.config import Settings

ENV = {
    "AI_PROVIDER": "groq",
    "GROQ_API_KEY": "gsk_FAKE_deadline_0123456789",
    "HF_TOKEN": "hf_FAKE_deadline_0123456789",
    "GROQ_BASE_URL": "http://groq.test/v1",
    "HF_BASE_URL": "http://hf.test/v1",
}
MESSAGES = [{"role": "user", "content": "hello"}]
SECRET = "deadline-test-secret"


class SlowProviders(ScriptedProviders):
    """Every provider call takes 'took' ms of fake time, as a slow provider would."""

    def __init__(self, clock: FakeClock, took: float) -> None:
        self._clock, self._took = clock, took
        super().__init__()

    def _handle(self, request: httpx.Request) -> httpx.Response:
        self._clock.advance(self._took)
        return super()._handle(request)


def _complete(chain: Any) -> Any:
    return chain.complete(chain=["groq", "huggingface"], messages=MESSAGES, schema=None, structured=False, tools=[], agent=False)


def test_without_a_deadline_the_chain_falls_through_to_the_next_provider() -> None:
    clock = FakeClock()
    providers = SlowProviders(clock, 5000)
    providers.load([fail(500), ok_chat("from hf")])
    result = _complete(make_chain(ENV, providers, clock))
    assert result.ok and len(providers.calls) == 2


def test_after_the_deadline_no_further_provider_is_called() -> None:
    clock = FakeClock()
    providers = SlowProviders(clock, 5000)
    providers.load([fail(500), ok_chat("from hf")])
    chain = make_chain(ENV, providers, clock)
    token = DEADLINE_AT_MS.set(clock() + 1000)  # the first (failing, slow) call takes 5 s
    try:
        result = _complete(chain)
    finally:
        DEADLINE_AT_MS.reset(token)
    assert not result.ok and result.error_code == "timeout"
    assert len(providers.calls) == 1  # Hugging Face was never asked: nothing more was spent
    assert result.tried[-1] == {"provider": "huggingface", "outcome": "timeout"}


def test_the_service_reads_x_deadline_ms_and_ignores_a_malformed_one() -> None:
    clock = FakeClock()
    providers = SlowProviders(clock, 5000)
    app = create_app(Settings(secret=SECRET, llm=LlmSettings.from_env(ENV)), http=providers.client, now_ms=clock)
    request = {"promptVersion": "interviewGenerator.v1", "messages": MESSAGES, "chain": ["groq", "huggingface"], "structured": False}
    body = json.dumps(request).encode()

    def call(deadline: str | None) -> Any:
        headers = {"Content-Type": "application/json", auth.HEADER: auth.sign(SECRET, "POST", "/v1/llm/complete", body)}
        if deadline is not None:
            headers["X-Deadline-Ms"] = deadline
        return app.test_client().post("/v1/llm/complete", data=body, headers=headers)

    providers.load([fail(500), ok_chat("from hf")])
    cut = call("1000").get_json()
    assert cut["ok"] is False and cut["error"]["code"] == "timeout" and len(providers.calls) == 1

    for bad in ("abc", "-5", "0", "99999999999", None):
        clock.advance(120_000)  # let the provider breakers recover between cases
        providers.load([fail(500), ok_chat("from hf")])
        served = call(bad).get_json()
        assert served["ok"] is True, bad  # a malformed or absent header means no deadline, never a failure
        assert len(providers.calls) == 2
    assert DEADLINE_AT_MS.get() is None  # nothing leaks between requests

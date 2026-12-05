"""The service runs ONE worker process with threads (ADR 0013), so the circuit breaker is hit from several threads at once. These tests
do that for real (threads released together by a barrier) and use a fake clock, so nothing sleeps."""

from __future__ import annotations

import threading
from collections.abc import Callable
from typing import Any

import httpx
from tests.llm_support import FakeClock, ScriptedProviders, fail, make_chain, ok_chat

from ai_service.capabilities.llm.breaker import CircuitBreaker

THREADS = 32


def run_together(work: Callable[[int], Any]) -> list[Any]:
    barrier = threading.Barrier(THREADS)
    out: list[Any] = [None] * THREADS

    def target(i: int) -> None:
        barrier.wait()
        out[i] = work(i)

    threads = [threading.Thread(target=target, args=(i,)) for i in range(THREADS)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=10)
        assert not t.is_alive()
    return out


def test_after_the_cooldown_exactly_one_thread_gets_the_half_open_trial():
    clock = FakeClock()
    breaker = CircuitBreaker(threshold=2, cooldown_ms=1000, now_ms=clock)
    breaker.record_failure()
    breaker.record_failure()
    assert breaker.state == "open"
    clock.advance(1000)
    allowed = run_together(lambda _i: breaker.can_request())
    assert allowed.count(True) == 1  # one trial at a time, however many callers arrive together
    assert breaker.snapshot()["state"] == "half_open"


def test_concurrent_failures_open_the_breaker_exactly_once_and_count_every_failure():
    clock = FakeClock()
    breaker = CircuitBreaker(threshold=5, cooldown_ms=1000, now_ms=clock)
    run_together(lambda _i: breaker.record_failure())
    snap = breaker.snapshot()
    assert snap["state"] == "open"
    assert snap["consecutiveFailures"] == THREADS  # no lost update


def test_concurrent_requests_through_the_chain_end_with_a_consistent_breaker_and_a_single_trial():
    providers, clock = ScriptedProviders(), FakeClock()
    env = {"AI_PROVIDER": "groq", "GROQ_API_KEY": "k", "AI_BREAKER_THRESHOLD": "2", "AI_BREAKER_COOLDOWN_MS": "1000"}
    chain = make_chain(env, providers, clock)
    for _ in range(2):  # open groq's breaker
        providers.load([fail(500)])
        chain.complete(chain=["groq"], messages=[{"role": "user", "content": "hi"}], schema=None, structured=False, tools=[], agent=False)
    assert chain.states()["groq"]["state"] == "open"

    clock.advance(1000)
    providers.load([ok_chat("hello")])  # only ONE provider call is expected: the half-open trial
    release = threading.Event()
    refused_count = threading.Semaphore(0)
    original = providers._handle

    def slow_trial(request: httpx.Request) -> httpx.Response:
        assert release.wait(10), "the other threads never finished"  # the trial stays in flight until everyone else has been turned away
        return original(request)

    providers.client = httpx.Client(transport=httpx.MockTransport(slow_trial))
    chain.http = providers.client

    def watcher() -> None:
        for _ in range(THREADS - 1):
            assert refused_count.acquire(timeout=10)
        release.set()

    w = threading.Thread(target=watcher)
    w.start()

    def work(_i: int) -> Any:
        result = chain.complete(
            chain=["groq"], messages=[{"role": "user", "content": "hi"}], schema=None, structured=False, tools=[], agent=False
        )
        if not result.ok:
            refused_count.release()
        return result

    results = run_together(work)
    w.join(timeout=10)
    served = [r for r in results if r.ok]
    refused = [r for r in results if not r.ok]
    assert len(served) == 1  # the single half-open trial
    assert len(refused) == THREADS - 1 and all(r.error_code == "unavailable" for r in refused)
    assert chain.states()["groq"] == {"state": "closed", "consecutiveFailures": 0}

"""A circuit breaker for one provider; the same states and rules as backend/src/ai/client/circuitBreaker.js.

closed: ``threshold`` consecutive outage failures open it. open: every call is refused for ``cooldown_ms``. half_open: after the
cooldown ONE trial is let through; success closes it, failure re-opens it. The clock is injected, so tests never sleep."""

from __future__ import annotations

import threading
from collections.abc import Callable


class CircuitBreaker:
    def __init__(self, threshold: int = 5, cooldown_ms: float = 30000, now_ms: Callable[[], float] | None = None) -> None:
        import time

        self.threshold = threshold
        self.cooldown_ms = cooldown_ms
        self._now = now_ms or (lambda: time.monotonic() * 1000)
        self.state = "closed"
        self.failures = 0
        self.opened_at = 0.0
        self.trial_in_flight = False
        self._lock = threading.Lock()  # gunicorn runs threads inside a worker

    def can_request(self) -> bool:
        with self._lock:
            if self.state == "open":
                if self._now() - self.opened_at < self.cooldown_ms:
                    return False
                self.state = "half_open"
                self.trial_in_flight = False
            if self.state == "half_open":
                if self.trial_in_flight:
                    return False  # one trial at a time
                self.trial_in_flight = True
            return True

    def record_success(self) -> None:
        with self._lock:
            self.state = "closed"
            self.failures = 0
            self.trial_in_flight = False

    def record_failure(self) -> None:
        with self._lock:
            self.trial_in_flight = False
            if self.state == "half_open":
                self._open()
                return
            self.failures += 1
            if self.failures >= self.threshold:
                self._open()

    def _open(self) -> None:
        self.state = "open"
        self.opened_at = self._now()

    def snapshot(self) -> dict[str, object]:
        with self._lock:
            return {"state": self.state, "consecutiveFailures": self.failures}

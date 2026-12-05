"""HMAC service authentication.

Header: ``X-Service-Auth: v1.<unix seconds>.<hex HMAC-SHA256>`` where the MAC covers
``<timestamp>.<METHOD>.<path>.<sha256 hex of the body>`` under the shared secret. Binding the method, path and body
digest means a captured header cannot be replayed against another endpoint or with another payload; the timestamp
bounds replay of the same request to the skew window. The comparison is constant-time.
"""

from __future__ import annotations

import hashlib
import hmac
import time

HEADER = "X-Service-Auth"
VERSION = "v1"


def body_digest(body: bytes) -> str:
    return hashlib.sha256(body).hexdigest()


def sign(secret: str, method: str, path: str, body: bytes, timestamp: int | None = None) -> str:
    ts = int(time.time()) if timestamp is None else timestamp
    message = f"{ts}.{method.upper()}.{path}.{body_digest(body)}".encode()
    mac = hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()
    return f"{VERSION}.{ts}.{mac}"


def parse_header(value: str | None) -> tuple[int, str] | None:
    """Return (timestamp, mac) if the header is well formed, else None. Checks shape only, not validity."""
    if not value:
        return None
    parts = value.split(".")
    if len(parts) != 3 or parts[0] != VERSION or not parts[1].isdigit() or not parts[2]:
        return None
    return int(parts[1]), parts[2]


def verify(secret: str, method: str, path: str, body: bytes, header: str, skew_seconds: int, now: float | None = None) -> bool:
    parsed = parse_header(header)
    if parsed is None or not secret:
        return False
    ts, mac = parsed
    if abs((time.time() if now is None else now) - ts) > skew_seconds:
        return False
    expected = sign(secret, method, path, body, ts).rsplit(".", 1)[1]
    return hmac.compare_digest(expected.encode(), mac.encode())

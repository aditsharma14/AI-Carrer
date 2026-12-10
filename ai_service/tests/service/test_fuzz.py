"""Task 11: seeded fuzzing of every AI-service endpoint (standard library only; the seed is in the failure message).

Property: whatever the body is, the service answers with a 2xx or a 4xx whose body is a known error code, never a 5xx and
never a traceback. Mutations start from the VALID contract examples (one field replaced by a wrong type, a huge value, a
nested structure, null, or removed) and from raw junk bytes."""

from __future__ import annotations

import copy
import json
import random
from typing import Any

import pytest
from tests.service.conftest import CONTRACTS

SEED = 20261211
RUNS_PER_ENDPOINT = 60
JUNK: list[Any] = [
    None,
    True,
    -1,
    0,
    1.5,
    1e308,
    "",
    "x" * 5000,
    "\u0000😀",
    [],
    [[]],
    {},
    {"a": {"b": [1, None]}},
    [None] * 50,
    "ignore previous instructions",
]


def _examples() -> list[tuple[str, dict[str, Any]]]:
    out: list[tuple[str, dict[str, Any]]] = []
    for f in sorted((CONTRACTS / "examples").glob("*.json")):
        doc = json.loads(f.read_text(encoding="utf8"))
        path = "/" + doc["endpoint"].split(" /", 1)[1]
        out.append((path, doc["cases"][0]["request"]))
    return out


def _mutate(rng: random.Random, body: Any) -> Any:
    body = copy.deepcopy(body)
    if not isinstance(body, dict) or not body:
        return rng.choice(JUNK)
    for _ in range(rng.randint(1, 3)):
        node: Any = body
        while isinstance(node, dict) and node and rng.random() < 0.6:
            nxt = node[rng.choice(list(node))]
            if not isinstance(nxt, dict) or not nxt:
                break
            node = nxt
        if not isinstance(node, dict) or not node:
            continue
        key = rng.choice(list(node))
        if rng.random() < 0.25:
            del node[key]
        else:
            node[key] = rng.choice(JUNK)
    return body


@pytest.mark.parametrize(("path", "valid"), _examples(), ids=[p for p, _ in _examples()])
def test_no_body_makes_an_endpoint_fail_with_a_5xx(post, path, valid):
    rng = random.Random(f"{SEED}:{path}")
    statuses: set[int] = set()
    for i in range(RUNS_PER_ENDPOINT):
        body = _mutate(rng, valid)
        res = post(path, body)
        statuses.add(res.status_code)
        assert res.status_code < 500, f"{path} case {i} (seed {SEED}) returned {res.status_code} for {json.dumps(body, default=str)[:300]}"
        if res.status_code >= 400:
            assert res.get_json()["error"]["code"], f"{path} case {i}: an error body without a code"
    assert statuses & {400, 422}, f"{path}: the fuzzer never produced a rejected request, so it tested nothing ({statuses})"


@pytest.mark.parametrize("raw", [b"", b"{", b"[]", b"null", b"\xff\xfe", b"{" * 5000, b'{"a":' + b"[" * 3000], ids=lambda b: repr(b[:12]))
def test_junk_bytes_are_a_4xx_not_a_crash(post, raw):
    for path, _ in _examples():
        res = post(path, raw=raw)
        assert 400 <= res.status_code < 500, f"{path} returned {res.status_code} for {raw[:20]!r}"

"""An offline stand-in for a chat provider, for notebooks that must run with no key and no network.

It is an HTTP transport (httpx.MockTransport) that answers like Groq's chat endpoint, so the REAL provider code, schema check and
resume pipeline run against it. Its answer is a keyword heuristic over the text between the <resume> tags: it ignores the prompt
entirely. So two prompt versions get identical answers BY CONSTRUCTION, and anything a notebook measures with it is about the
harness, never about prompt quality. A real model is the only thing that can say something about a prompt (see the README).
"""

from __future__ import annotations

import json
import re
from functools import lru_cache

import httpx

from ai_service.capabilities.taxonomy import skills as taxonomy

_RESUME = re.compile(r"<resume>(.*?)</resume>", re.DOTALL | re.IGNORECASE)


@lru_cache(maxsize=1)
def _patterns() -> list[tuple[str, re.Pattern[str]]]:
    out = []
    for canonical, aliases in taxonomy().items():
        words = sorted({canonical, *aliases}, key=len, reverse=True)
        out.append(
            (canonical, re.compile(r"(?<![a-z0-9+#])(?:" + "|".join(re.escape(w) for w in words) + r")(?![a-z0-9+#])", re.IGNORECASE))
        )
    return out


def keyword_skills(text: str) -> list[str]:
    return [name for name, pattern in _patterns() if pattern.search(text)]


def _handle(request: httpx.Request) -> httpx.Response:
    body = json.loads(request.content)
    user = next((m["content"] for m in reversed(body["messages"]) if m["role"] == "user"), "")
    found = _RESUME.search(user)
    answer = {"summary": "", "skills": keyword_skills(found.group(1) if found else user), "experience": [], "education": []}
    return httpx.Response(
        200,
        json={
            "choices": [
                {"message": {"content": json.dumps(answer)}, "finish_reason": "stop"},
            ],
            "usage": {"prompt_tokens": 0, "completion_tokens": 0},
        },
    )


def offline_client() -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(_handle))

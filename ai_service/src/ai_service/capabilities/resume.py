"""Resume text to structured data, with the injection defenses applied; a port of ``structureResumeDetailed`` in
backend/src/ai/services/resumeParser.service.js (the file extraction stays in Node):

1. ``redact_injection`` removes sentences that read as instructions to an AI, BEFORE the model sees the text;
2. the resumeParser.v2 prompt tells the model what attacks look like;
3. ``ground_skills`` drops any returned skill the text does not support.

`build_prompt` is the product's prompt unless the evaluation lab passes an archived version for an A/B.
Returns what the product stores plus a ``security`` report for flagging. The stub's keyword heuristic is not here: a chain that reaches the
stub is finished by Node."""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass
from importlib import resources
from typing import Any

from ai_service.capabilities.llm.chain import ChainResult, LlmChain
from ai_service.capabilities.prompts.resume_parser import build_resume_parser_prompt
from ai_service.capabilities.security.grounding import ground_skills
from ai_service.capabilities.security.injection import redact_injection


def resume_schema() -> dict[str, Any]:
    loaded: dict[str, Any] = json.loads(
        (resources.files("ai_service.capabilities") / "schemas" / "resumeParser.v2.json").read_text(encoding="utf8")
    )
    return loaded


@dataclass
class Structured:
    chain: ChainResult
    structured_data: dict[str, Any] | None = None
    security: dict[str, Any] | None = None


def structure_resume(
    chain: LlmChain,
    raw_text: str,
    names: list[str],
    build_prompt: Callable[[str], list[dict[str, str]]] = build_resume_parser_prompt,
) -> Structured:
    guarded = redact_injection(raw_text)
    result = chain.complete(
        chain=names,
        messages=build_prompt(guarded.text),
        schema=resume_schema(),
        structured=True,
        tools=[],
        agent=False,
    )
    if not result.ok:
        return Structured(result)
    data = result.content
    grounded = ground_skills(data.get("skills"), guarded.text)
    security = {
        "suspicious": guarded.suspicious,
        "rules": guarded.rules,
        "redactions": guarded.redactions,
        "droppedSkills": grounded["dropped"],
    }
    return Structured(result, {**data, "skills": grounded["kept"]}, security)

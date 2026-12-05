"""The careerCoach.v2 prompt (a port of backend/src/ai/prompts/careerCoach.v2.js). Retrieved context, tool results and the earlier
conversation summary reach the model as tagged data in the user turn, never as system messages."""

from __future__ import annotations

import math
from typing import Any

from ai_service.capabilities.prompts.data_block import DATA_RULE, data_block

VERSION = "careerCoach.v2"


def js_truthy(value: Any) -> bool:
    """JavaScript truthiness for JSON values: ``{}`` and ``[]`` are truthy, ``""``, ``0``, ``null`` and ``false`` are not."""
    if value is None or value is False or value == "":
        return False
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return not (value == 0 or (isinstance(value, float) and math.isnan(value)))
    return True


def build_career_coach_prompt(
    message: str,
    history: list[dict[str, str]] | None = None,
    retrieved_context: list[dict[str, str]] | None = None,
    tool_result: Any = None,
    earlier_summary: Any = None,
) -> list[dict[str, str]]:
    history = history or []
    retrieved_context = retrieved_context or []
    context_block = (
        data_block("context", "\n---\n".join(c["text"] for c in retrieved_context))
        if retrieved_context
        else "(no relevant context retrieved for this question)"
    )
    parts = [
        # Present only when a long conversation was cut to fit the budget: what the cut turns were about.
        f"Earlier in this conversation (older messages were shortened):\n{data_block('earlier_conversation', earlier_summary)}"
        if js_truthy(earlier_summary)
        else None,
        "Background retrieved for this question:",
        context_block,
        f"Result of the tool you called:\n{data_block('tool_result', tool_result)}" if js_truthy(tool_result) else None,
        f"Question: {message}",
    ]
    final_user_turn = "\n\n".join(p for p in parts if p)
    return [
        {
            "role": "system",
            "content": (
                "You are a career coach. Ground every answer in the background provided — never give generic advice when "
                "specific resume or skill-gap data is available. Give one or two concrete next steps. " + DATA_RULE
            ),
        },
        *({"role": m["role"], "content": m["text"]} for m in history),
        {"role": "user", "content": final_user_turn},
    ]

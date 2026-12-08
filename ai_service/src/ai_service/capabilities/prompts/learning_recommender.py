"""The learningRecommender.v2 prompt (a port of backend/src/ai/prompts/learningRecommender.v2.js). Skill gaps and earlier
recommendations reach the model as tagged data."""

from __future__ import annotations

from typing import Any

from ai_service.capabilities.prompts.career_coach import js_truthy
from ai_service.capabilities.prompts.data_block import DATA_RULE, data_block

VERSION = "learningRecommender.v2"


def build_learning_recommender_prompt(target_role: str, gaps: list[dict[str, str]], tool_result: Any = None) -> list[dict[str, str]]:
    parts = [
        data_block("skill_gaps", ", ".join(f"{g['skill']} ({g['priority']})" for g in gaps)),
        "Recommend one resource per gap, highest priority first. Set url to null if you are not certain of the exact URL.",
    ]
    if js_truthy(tool_result):
        parts.append(
            "Resources already recommended in a previous session — prefer a different one where reasonable:\n"
            + data_block("tool_result", tool_result)
        )
    return [
        {
            "role": "system",
            "content": (
                f"You recommend specific, well-known learning resources (courses, docs, books) for a candidate targeting a {target_role} role, "
                "based only on the skill gaps given. Do not invent resources you are not reasonably confident exist. " + DATA_RULE
            ),
        },
        {"role": "user", "content": "\n\n".join(parts)},
    ]

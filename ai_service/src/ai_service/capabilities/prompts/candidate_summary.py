"""The candidateSummary.v2 prompt (a port of backend/src/ai/prompts/candidateSummary.v2.js). The candidate's name, skills and any tool
result reach the model as tagged data; the system message tells it to flag only what the data supports."""

from __future__ import annotations

from typing import Any

from ai_service.capabilities.prompts.career_coach import js_truthy
from ai_service.capabilities.prompts.data_block import DATA_RULE, data_block

VERSION = "candidateSummary.v2"


def build_candidate_summary_prompt(
    candidate_profile: dict[str, Any], match_result: dict[str, Any], tool_result: Any = None
) -> list[dict[str, str]]:
    matched = ", ".join(match_result["matchedSkills"]) or "none"
    gaps = ", ".join(match_result["gapSkills"]) or "none"
    parts = [
        data_block(
            "candidate_data",
            f"Name: {candidate_profile['name']}\nMatch score: {match_result['score']}%\nMatched skills: {matched}\nGaps: {gaps}",
        )
    ]
    if js_truthy(tool_result):
        parts.append(f"Full resume from the tool you called:\n{data_block('tool_result', tool_result)}")
    parts.append("Write 3-5 sentences: fit, strengths, and any evidence-based gaps.")
    return [
        {
            "role": "system",
            "content": (
                "You write evidence-based recruiter-facing candidate summaries. Flag only concerns backed by the data given — "
                "never speculate about protected characteristics (age, gender, ethnicity, etc.) or anything not in the data. " + DATA_RULE
            ),
        },
        {"role": "user", "content": "\n\n".join(parts)},
    ]

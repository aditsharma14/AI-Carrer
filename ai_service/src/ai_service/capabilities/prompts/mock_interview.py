"""The mockInterviewAgent.v2 prompt (a port of backend/src/ai/prompts/mockInterviewAgent.v2.js). It grades a FINISHED transcript: the
question and answer pairs reach the model as tagged data."""

from __future__ import annotations

from typing import Any

from ai_service.capabilities.prompts.career_coach import js_truthy
from ai_service.capabilities.prompts.data_block import DATA_RULE, data_block

VERSION = "mockInterviewAgent.v2"


def build_mock_interview_prompt(target_role: str, transcript: list[dict[str, str]], tool_result: Any = None) -> list[dict[str, str]]:
    # JSON.stringify omits an undefined member: an unanswered last question has no "answer" key (not null).
    pairs: list[dict[str, str]] = []
    for i in range(0, len(transcript), 2):
        pair = {"question": transcript[i]["text"]}
        if i + 1 < len(transcript):
            pair["answer"] = transcript[i + 1]["text"]
        pairs.append(pair)
    parts = [data_block("transcript", pairs)]
    if js_truthy(tool_result):
        parts.append(f"Candidate background from the tool you called:\n{data_block('tool_result', tool_result)}")
    parts.append("Score each question from 0 to 100 and list strengths and improvements.")
    return [
        {
            "role": "system",
            "content": (
                f"You evaluate a finished mock interview for a {target_role} role. "
                "Be specific and evidence-based — every strength, improvement, and score must trace back to something the candidate "
                "actually said. " + DATA_RULE
            ),
        },
        {"role": "user", "content": "\n\n".join(parts)},
    ]

"""One career-coach model turn: the careerCoach.v2 prompt built from the turn's data, run through the provider chain with the agent
envelope (a reply, or a tool call). The loop, the tools and the budgets stay with the caller (checkpoint (c))."""

from __future__ import annotations

from typing import Any

from ai_service.capabilities.llm.chain import ChainResult, LlmChain
from ai_service.capabilities.prompts.career_coach import build_career_coach_prompt


def coach_turn(chain: LlmChain, turn: dict[str, Any], tools: list[dict[str, Any]], names: list[str]) -> ChainResult:
    messages = build_career_coach_prompt(
        turn["message"],
        turn.get("history"),
        turn.get("retrievedContext"),
        turn.get("toolResult"),
        turn.get("earlierSummary"),
    )
    return chain.complete(chain=names, messages=messages, schema=None, structured=False, tools=tools, agent=True)

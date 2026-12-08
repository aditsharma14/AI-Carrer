"""The career coach as an agent definition: its prompt, built from the run's input and the folded tool results, and a model port over the
provider chain. The other agents are in agents.py; they share the ChainModel below."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ai_service.capabilities.agent.loop import ModelError, ModelReply
from ai_service.capabilities.llm.chain import LlmChain
from ai_service.capabilities.prompts.career_coach import VERSION, build_career_coach_prompt


@dataclass
class CoachAgent:
    message: str
    history: list[dict[str, str]]
    retrieved_context: list[dict[str, str]]
    earlier_summary: str | None = None
    name: str = "careerCoach"
    prompt_version: str = VERSION

    def build_messages(self, folded: Any) -> list[dict[str, str]]:
        return build_career_coach_prompt(self.message, self.history, self.retrieved_context, folded, self.earlier_summary)


class ChainModel:
    """One model call through the provider chain with the agent envelope (a reply, or a tool call)."""

    def __init__(self, chain: LlmChain, names: list[str], output_schema: dict[str, Any] | None = None) -> None:
        self.chain = chain
        self.names = names
        self.output_schema = output_schema  # a structured agent (interview, learning): the reply must match it

    def complete(self, messages: list[dict[str, str]], tools: list[dict[str, Any]], remaining_ms: float) -> ModelReply:
        result = self.chain.complete(
            chain=self.names,
            messages=messages,
            schema=self.output_schema,
            structured=self.output_schema is not None,
            tools=tools,
            agent=True,
        )
        if not result.ok:
            raise ModelError(result.error_code)
        content = result.content
        call = content.get("toolCall")
        usage = {
            "provider": result.provider,
            "model": result.model,
            "tokensIn": result.tokens_in,
            "tokensOut": result.tokens_out,
            "latencyMs": result.latency_ms,
        }
        return ModelReply(reply=content.get("reply"), tool_calls=[call] if call else [], usage=usage)

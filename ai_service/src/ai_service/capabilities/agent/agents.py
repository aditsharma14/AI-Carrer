"""The agent definitions the service can run: each one is a name, a prompt version and the prompt built from the run's input and the
folded tool results. The step loop (loop.py) is the same for all of them; what differs is the prompt and what the reply looks like.

careerCoach is in coach_agent.py. The other three (hiring, interview, learning and its approval variant learningPlan) are here. Their
prompts are ports of backend/src/ai/prompts/*.v2.js, proven byte for byte against goldens (tests/parity/test_security_parse.py)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ai_service.capabilities.agent.coach_agent import CoachAgent
from ai_service.capabilities.agent.loop import AgentSpec
from ai_service.capabilities.prompts import candidate_summary, learning_recommender, mock_interview
from ai_service.service.models import AgentInput, AgentRunRequest, HiringInput, InterviewInput, LearningInput


@dataclass
class HiringAgent:
    candidate_profile: dict[str, Any]
    match_result: dict[str, Any]
    name: str = "hiring"
    prompt_version: str = candidate_summary.VERSION

    def build_messages(self, folded: Any) -> list[dict[str, str]]:
        return candidate_summary.build_candidate_summary_prompt(self.candidate_profile, self.match_result, folded)


@dataclass
class InterviewAgent:
    target_role: str
    transcript: list[dict[str, str]]
    name: str = "interview"
    prompt_version: str = mock_interview.VERSION

    def build_messages(self, folded: Any) -> list[dict[str, str]]:
        return mock_interview.build_mock_interview_prompt(self.target_role, self.transcript, folded)


@dataclass
class LearningAgent:
    target_role: str
    gaps: list[dict[str, str]]
    name: str = "learning"  # or learningPlan: the same prompt, the runtime offers it the write tool
    prompt_version: str = learning_recommender.VERSION

    def build_messages(self, folded: Any) -> list[dict[str, str]]:
        return learning_recommender.build_learning_recommender_prompt(self.target_role, self.gaps, folded)


def build_agent(payload: AgentRunRequest) -> AgentSpec:
    """The agent the request names. ``AgentRunRequest`` has already checked that the input is the one this agent takes."""
    data = payload.input
    if isinstance(data, AgentInput):
        return CoachAgent(
            data.message,
            [{"role": m.role, "text": m.text} for m in data.history],
            [{"text": c.text} for c in data.retrieved_context],
            data.earlier_summary,
        )
    if isinstance(data, HiringInput):
        profile = {"name": data.candidate_profile.name}
        match = {
            "score": data.match_result.score,
            "matchedSkills": data.match_result.matched_skills,
            "gapSkills": data.match_result.gap_skills,
        }
        return HiringAgent(profile, match)
    if isinstance(data, InterviewInput):
        return InterviewAgent(data.target_role, [{"role": t.role, "text": t.text} for t in data.transcript])
    if isinstance(data, LearningInput):
        return LearningAgent(data.target_role, [{"skill": g.skill, "priority": g.priority} for g in data.gaps], name=payload.agent)
    raise ValueError("unknown agent input")  # unreachable: the request model admits only the four input shapes

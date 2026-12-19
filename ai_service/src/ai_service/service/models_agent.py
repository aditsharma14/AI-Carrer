"""Part of models (split out to keep each file small; no behaviour change)."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from ai_service.service.models import CoachContextItem, CoachHistoryItem, Provider, Wire


# --- POST /v1/agent/run ---------------------------------------------------------------------------------------------
class AgentTool(Wire):
    name: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    description: Annotated[str, StringConstraints(max_length=5000)] = ""
    parameters: dict[str, Any]
    write: bool = False
    permitted: bool  # Node decided this from the caller's role; the role itself never reaches the service


class AgentInput(Wire):
    message: Annotated[str, StringConstraints(max_length=100_000)]
    history: list[CoachHistoryItem] = Field(default_factory=list, max_length=200)
    retrieved_context: list[CoachContextItem] = Field(default_factory=list, max_length=100)
    earlier_summary: Annotated[str, StringConstraints(max_length=100_000)] | None = None


class AgentCandidateProfile(Wire):
    name: Annotated[str, StringConstraints(max_length=500)]


class AgentMatchResult(Wire):
    score: int | float = Field(ge=0, le=100)
    matched_skills: list[Annotated[str, StringConstraints(max_length=200)]] = Field(max_length=200)
    gap_skills: list[Annotated[str, StringConstraints(max_length=200)]] = Field(max_length=200)


class HiringInput(Wire):
    """The recruiter-facing candidate summary agent (hiring). Node has already filtered by tenant; this is only what the prompt needs."""

    candidate_profile: AgentCandidateProfile
    match_result: AgentMatchResult


class TranscriptTurn(Wire):
    role: Annotated[str, StringConstraints(max_length=20)]
    text: Annotated[str, StringConstraints(max_length=100_000)]


class InterviewInput(Wire):
    """The mock-interview grading agent (interview): a FINISHED transcript."""

    target_role: Annotated[str, StringConstraints(max_length=500)]
    transcript: list[TranscriptTurn] = Field(max_length=200)


class LearningGap(Wire):
    skill: Annotated[str, StringConstraints(max_length=200)]
    priority: Annotated[str, StringConstraints(max_length=50)]


class LearningInput(Wire):
    """The learning-resource agents (learning, and learningPlan which may also propose saving the plan)."""

    target_role: Annotated[str, StringConstraints(max_length=500)]
    gaps: list[LearningGap] = Field(max_length=100)


AgentName = Literal["careerCoach", "hiring", "interview", "learning", "learningPlan"]
INPUT_FOR_AGENT: dict[str, type[BaseModel]] = {
    "careerCoach": AgentInput,
    "hiring": HiringInput,
    "interview": InterviewInput,
    "learning": LearningInput,
    "learningPlan": LearningInput,
}


class AgentBudget(Wire):
    max_steps: int = Field(ge=1, le=50)
    max_total_tokens: int = Field(ge=1, le=1_000_000)
    max_wall_ms: int = Field(ge=0, le=600_000)
    max_tool_calls_per_step: int = Field(ge=1, le=20)
    max_tool_errors: int = Field(ge=1, le=20)


class AgentState(Wire):
    results: list[dict[str, Any]] = Field(max_length=500)
    calls: list[str] = Field(max_length=500)
    tool_errors: dict[str, int]
    untrusted: bool


class AgentUsage(Wire):
    steps: int = Field(ge=0)
    tool_calls: int = Field(ge=0)
    tokens_in: int = Field(ge=0)
    tokens_out: int = Field(ge=0)
    active_ms: int = Field(ge=0)


class AgentResume(Wire):
    state: AgentState
    usage: AgentUsage
    step_index: int = Field(ge=0)


class AgentRunRequest(Wire):
    agent: AgentName
    input: AgentInput | HiringInput | InterviewInput | LearningInput
    output_schema: dict[str, Any] | None = None  # the structured reply to produce (JSON Schema from Node's Zod schema)
    tools: list[AgentTool] = Field(max_length=32)
    budget: AgentBudget
    chain: list[Provider] = Field(min_length=1, max_length=3)
    run_id: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    callback_token: Annotated[str, StringConstraints(min_length=1, max_length=2048)]
    allow_writes: bool = False
    resume: AgentResume | None = None

    @model_validator(mode="after")
    def _distinct(self) -> AgentRunRequest:
        if len(set(self.chain)) != len(self.chain):
            raise ValueError("chain lists a provider twice")
        if not isinstance(self.input, INPUT_FOR_AGENT[self.agent]):
            raise ValueError("input does not match the agent")
        return self

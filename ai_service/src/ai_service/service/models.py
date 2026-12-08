"""Request and response models. They mirror ``contracts/*.json`` (camelCase on the wire); a test proves the two agree."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from pydantic.alias_generators import to_camel

Skill = Annotated[str, StringConstraints(min_length=1, max_length=100)]
MAX_SKILLS = 200


class Wire(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)


class SkillsRequest(Wire):
    resume_skills: list[Skill] = Field(max_length=MAX_SKILLS)
    job_skills: list[Skill] = Field(max_length=MAX_SKILLS)


class SkillsResponse(Wire):
    matched_skills: list[str]
    gap_skills: list[str]


# --- POST /v1/match/score-jobs ------------------------------------------------------------------------------------
MAX_JOBS = 100
MAX_CHUNKS = 64
MAX_DIM = 4096
Vector = Annotated[list[float], Field(max_length=MAX_DIM)]
ScoreMethod = Literal["semantic", "keyword"]


class ScoreJobsJob(Wire):
    id: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    title: Annotated[str, StringConstraints(max_length=500)]
    description: Annotated[str, StringConstraints(max_length=100_000)] | None = None
    skills: list[Skill] = Field(max_length=MAX_SKILLS)
    vectors: list[Vector] = Field(max_length=MAX_CHUNKS)


class ScoreJobsRequest(Wire):
    resume_skills: list[Skill] = Field(max_length=MAX_SKILLS)
    resume_text: Annotated[str, StringConstraints(max_length=1_000_000)]
    resume_vectors: list[Vector] = Field(max_length=MAX_CHUNKS * 4)
    jobs: list[ScoreJobsJob] = Field(max_length=MAX_JOBS)


class ScoredJob(Wire):
    job_id: str
    score: Annotated[int, Field(ge=0, le=100)]
    score_method: ScoreMethod
    matched_skills: list[str]
    gap_skills: list[str]


class ScoreJobsResponse(Wire):
    results: list[ScoredJob]


# --- POST /v1/retrieval/hybrid ------------------------------------------------------------------------------------
MAX_DOCS = 20_000
ChunkId = Annotated[str, StringConstraints(min_length=1, max_length=200)]


class Chunk(Wire):
    id: ChunkId
    text: Annotated[str, StringConstraints(max_length=100_000)]


class VectorHit(Wire):
    id: ChunkId
    score: float


class HybridRequest(Wire):
    query: Annotated[str, StringConstraints(max_length=10_000)]
    chunks: list[Chunk] = Field(max_length=MAX_DOCS)
    vector_hits: list[VectorHit] | None = Field(default=None, max_length=MAX_DOCS)


class RankedChunk(Wire):
    id: str
    score: float


class FusedOwner(Wire):
    id: str
    score: float
    ranks: list[int | None]


class HybridResponse(Wire):
    lexical_chunks: list[RankedChunk]
    fused: list[FusedOwner]


# --- POST /v1/embed -----------------------------------------------------------------------------------------------
MAX_EMBED_TEXTS = 64
MAX_EMBED_TEXT_CHARS = 20_000
MAX_EMBED_TOTAL_CHARS = 200_000
InputType = Literal["document", "query"]


class EmbedRequest(Wire):
    texts: list[Annotated[str, StringConstraints(max_length=MAX_EMBED_TEXT_CHARS)]] = Field(min_length=1, max_length=MAX_EMBED_TEXTS)
    input_type: InputType = "document"

    @model_validator(mode="after")
    def _total_size(self) -> EmbedRequest:
        if sum(len(t) for t in self.texts) > MAX_EMBED_TOTAL_CHARS:
            raise ValueError("too much text in one request")
        return self


class EmbedResponse(Wire):
    model: str
    dimensions: int
    vectors: list[list[float]]


# --- POST /v1/llm/complete ------------------------------------------------------------------------------------------
Provider = Literal["groq", "huggingface", "ollama"]


class LlmMessage(Wire):
    role: Annotated[str, StringConstraints(max_length=20)]
    content: Annotated[str, StringConstraints(max_length=1_000_000)]


class LlmTool(Wire):
    name: Annotated[str, StringConstraints(max_length=100)]
    description: Annotated[str, StringConstraints(max_length=5000)] | None = None
    parameters: dict[str, Any] | None = None


class LlmRequest(Wire):
    prompt_version: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    messages: list[LlmMessage] = Field(min_length=1, max_length=200)
    chain: list[Provider] = Field(min_length=1, max_length=3)
    structured: bool = False
    output_schema: dict[str, Any] | None = Field(default=None, alias="schema")
    tools: list[LlmTool] = Field(default_factory=list, max_length=32)
    agent: bool = False

    @model_validator(mode="after")
    def _consistent(self) -> LlmRequest:
        if len(set(self.chain)) != len(self.chain):
            raise ValueError("chain lists a provider twice")
        if self.structured and self.output_schema is None:
            raise ValueError("structured output needs a schema")
        return self


# --- POST /v1/resume/structure and POST /v1/coach/complete ----------------------------------------------------------
class ResumeStructureRequest(Wire):
    text: Annotated[str, StringConstraints(max_length=1_000_000)]
    chain: list[Provider] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def _distinct(self) -> ResumeStructureRequest:
        if len(set(self.chain)) != len(self.chain):
            raise ValueError("chain lists a provider twice")
        return self


class CoachHistoryItem(Wire):
    role: Annotated[str, StringConstraints(max_length=20)]
    text: Annotated[str, StringConstraints(max_length=100_000)]


class CoachContextItem(Wire):
    text: Annotated[str, StringConstraints(max_length=100_000)]


class CoachRequest(Wire):
    message: Annotated[str, StringConstraints(max_length=100_000)]
    history: list[CoachHistoryItem] = Field(default_factory=list, max_length=200)
    retrieved_context: list[CoachContextItem] = Field(default_factory=list, max_length=100)
    tool_result: Any = None
    earlier_summary: Any = None
    tools: list[LlmTool] = Field(default_factory=list, max_length=32)
    chain: list[Provider] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def _distinct(self) -> CoachRequest:
        if len(set(self.chain)) != len(self.chain):
            raise ValueError("chain lists a provider twice")
        return self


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

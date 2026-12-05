"""Request and response models. They mirror ``contracts/*.json`` (camelCase on the wire); a test proves the two agree."""

from __future__ import annotations

from typing import Annotated, Literal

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

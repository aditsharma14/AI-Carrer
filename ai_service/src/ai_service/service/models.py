"""Request and response models. They mirror ``contracts/*.json`` (camelCase on the wire); a test proves the two agree."""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints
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

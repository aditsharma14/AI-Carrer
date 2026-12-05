"""Skill matching: the deterministic part of match scoring. Port of `diffSkills` in backend/src/ai/services/jobMatcher.service.js."""

from __future__ import annotations

import re

_NON_ALNUM = re.compile(r"[^a-z0-9]")


def normalize(skill: str) -> str:
    """Lower-case and drop everything except a-z and 0-9, exactly as the JS `normalize` does."""
    return _NON_ALNUM.sub("", skill.lower())


def diff_skills(resume_skills: list[str], job_skills: list[str]) -> tuple[list[str], list[str]]:
    """Return (matched, gaps): the job's skills the resume does / does not list, in the job's order and spelling."""
    have = {normalize(s) for s in resume_skills}
    matched = [s for s in job_skills if normalize(s) in have]
    gaps = [s for s in job_skills if normalize(s) not in have]
    return matched, gaps

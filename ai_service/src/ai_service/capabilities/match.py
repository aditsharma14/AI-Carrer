"""Skill matching: the deterministic part of match scoring. Port of `diffSkills` in backend/src/ai/services/jobMatcher.service.js."""

from __future__ import annotations

import re
from collections.abc import Sequence

from ai_service.capabilities.lexical import coverage, tokenize
from ai_service.capabilities.numeric import clamp_percent, cosine, cosine_full, js_round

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


# --- scoring (ports of seekerMatching.js and jobMatcher.service.js) ---------------------------------------------


def semantic_score(job_vectors: Sequence[Sequence[float]], resume_vectors: Sequence[Sequence[float]]) -> int:
    """What a seeker sees: for each job chunk its best cosine against the resume's chunks, averaged, as a 0-100 integer."""
    best = [max(cosine(jv, rv) for rv in resume_vectors) for jv in job_vectors]
    total = 0.0
    for v in best:
        total += v
    return clamp_percent(total / len(best))


def pairwise_score(job_vector: Sequence[float], resume_vector: Sequence[float]) -> int:
    """What a recruiter's ranking uses: cosine of the job's vector and the whole resume's, `Math.round(sim * 100)`."""
    return js_round(cosine_full(job_vector, resume_vector) * 100)


def keyword_score(job_title: str, job_description: str | None, resume_text: str, matched: int, gaps: int) -> int:
    """The keyword-only score a job gets before it has vectors: the share of listed skills the resume has, else term coverage."""
    listed = matched + gaps
    if listed > 0:
        return js_round(matched / listed * 100)
    return js_round(coverage(tokenize(f"{job_title} {job_description or ''}"), resume_text) * 100)

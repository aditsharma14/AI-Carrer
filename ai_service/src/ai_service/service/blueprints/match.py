"""Matching capability endpoints."""

from __future__ import annotations

from flask import Blueprint, Response, jsonify, request

from ai_service.capabilities.masking import mask_resume_text
from ai_service.capabilities.match import diff_skills, keyword_score, semantic_score
from ai_service.service.errors import ApiError
from ai_service.service.models import ScoredJob, ScoreJobsRequest, ScoreJobsResponse, SkillsRequest, SkillsResponse

bp = Blueprint("match", __name__, url_prefix="/v1/match")


def _json_body() -> object:
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send application/json.")
    return request.get_json(silent=True)


@bp.post("/skills")
def skills() -> Response:
    payload = SkillsRequest.model_validate(_json_body())
    matched, gaps = diff_skills(payload.resume_skills, payload.job_skills)
    return jsonify(SkillsResponse(matched_skills=matched, gap_skills=gaps).model_dump(by_alias=True))


@bp.post("/score-jobs")
def score_jobs() -> Response:
    """One page of jobs scored against one resume: the skills diff plus a semantic score from the vectors Node sends, or the
    keyword score for a job (or a resume) that has no vectors yet. Node did the tenant filtering and the vector reads."""
    payload = ScoreJobsRequest.model_validate(_json_body())
    results: list[ScoredJob] = []
    resume_text = mask_resume_text(payload.resume_text)  # Node masks it too; masking is idempotent, so the service does not rely on that
    for job in payload.jobs:
        matched, gaps = diff_skills(payload.resume_skills, job.skills)
        if payload.resume_vectors and job.vectors:
            results.append(
                ScoredJob(
                    job_id=job.id,
                    score=semantic_score(job.vectors, payload.resume_vectors),
                    score_method="semantic",
                    matched_skills=matched,
                    gap_skills=gaps,
                )
            )
        else:
            score = keyword_score(job.title, job.description, resume_text, len(matched), len(gaps))
            results.append(ScoredJob(job_id=job.id, score=score, score_method="keyword", matched_skills=matched, gap_skills=gaps))
    return jsonify(ScoreJobsResponse(results=results).model_dump(by_alias=True))

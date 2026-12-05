"""Matching capability endpoints."""

from __future__ import annotations

from flask import Blueprint, Response, jsonify, request

from ai_service.capabilities.match import diff_skills
from ai_service.service.errors import ApiError
from ai_service.service.models import SkillsRequest, SkillsResponse

bp = Blueprint("match", __name__, url_prefix="/v1/match")


@bp.post("/skills")
def skills() -> Response:
    if not request.is_json:
        raise ApiError(415, "unsupported_media_type", "Send application/json.")
    payload = SkillsRequest.model_validate(request.get_json(silent=True))
    matched, gaps = diff_skills(payload.resume_skills, payload.job_skills)
    return jsonify(SkillsResponse(matched_skills=matched, gap_skills=gaps).model_dump(by_alias=True))

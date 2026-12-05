from __future__ import annotations

import math

from tests.parity.conftest import golden

from ai_service.capabilities.calibration import calibrate_score
from ai_service.capabilities.chunking import chunk_job, chunk_text
from ai_service.capabilities.embeddings import stub
from ai_service.capabilities.match import diff_skills, keyword_score, pairwise_score, semantic_score
from ai_service.capabilities.numeric import clamp_percent, cosine, cosine_full, js_round


def test_cosine_matches_bit_for_bit():
    for case in golden("scoring")["cosines"]:
        assert cosine(case["a"], case["b"]) == case["cosine"]
        full = cosine_full(case["a"], case["b"])
        assert (math.isnan(full) and case["cosineSimilarity"] == "NaN") or full == case["cosineSimilarity"]


def test_semantic_and_pairwise_scores_match_for_every_job_resume_pair_on_the_stub_embedder(dataset):
    g = golden("scoring")
    resume_vecs = {r["id"]: [stub.embed(c["text"]) for c in chunk_text(r["text"])] for r in dataset["resumes"]}
    resume_whole = {r["id"]: stub.embed(r["text"]) for r in dataset["resumes"]}
    job_vecs = {
        j["id"]: [
            stub.embed(c["text"])
            for c in chunk_job({"title": j["title"], "description": j["description"], "requirements": {"skills": j["requiredSkills"]}})
        ]
        for j in dataset["jobs"]
    }
    job_whole = {j["id"]: stub.embed(j["description"]) for j in dataset["jobs"]}
    assert len(g["semanticPairs"]) == len(dataset["jobs"]) * len(dataset["resumes"]) == 1022
    for job_id, resume_id, score in g["semanticPairs"]:
        assert semantic_score(job_vecs[job_id], resume_vecs[resume_id]) == score, (job_id, resume_id)
    for job_id, resume_id, score in g["pairwisePairs"]:
        assert pairwise_score(job_whole[job_id], resume_whole[resume_id]) == score, (job_id, resume_id)


def test_synthetic_semantic_cases():
    for case in golden("scoring")["synthSemantic"]:
        assert semantic_score(case["jobVectors"], case["resumeVectors"]) == case["score"]


def test_rounding_follows_math_round_not_python_round():
    for case in golden("scoring")["roundHalves"]:
        assert clamp_percent(case["similarity"]) == case["rounded"]
    assert js_round(12.5) == 13 and round(12.5) == 12  # the difference that makes js_round necessary
    assert js_round(-0.5) == 0 and js_round(-1.5) == -1  # Math.round(-1.5) is -1


def test_keyword_score_matches():
    for case in golden("scoring")["keyword"]:
        assert keyword_score(case["title"], case["description"], case["resume"], case["matched"], case["gaps"]) == case["score"]


def test_skills_diff_matches_for_every_pair_and_edge_case(dataset):
    g = golden("skills")
    resumes = {r["id"]: r for r in dataset["resumes"]}
    jobs = {j["id"]: j for j in dataset["jobs"]}
    for job_id, resume_id, result in g["pairs"]:
        matched, gaps = diff_skills(resumes[resume_id]["gold"]["skills"], jobs[job_id]["requiredSkills"])
        assert {"matchedSkills": matched, "gapSkills": gaps} == result
    for case in g["edge"]:
        matched, gaps = diff_skills(case["resumeSkills"], case["jobSkills"])
        assert {"matchedSkills": matched, "gapSkills": gaps} == case["result"]


def test_calibration_matches_the_integer_score_on_the_whole_grid():
    models = golden("calibration")["models"]
    assert {"committedSemantic", "synthPlatt", "synthPlattSteep", "synthIso", "synthIsoOne"} <= set(models)
    for name, model in models.items():
        for raw, expected in model["points"]:
            assert calibrate_score(raw, model["method"], model["params"]) == expected, (name, raw)

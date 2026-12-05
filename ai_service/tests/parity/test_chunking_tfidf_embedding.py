from __future__ import annotations

from tests.parity.conftest import approx, golden

from ai_service.capabilities.chunking import chunk_job, chunk_resume, chunk_resume_version, chunk_text
from ai_service.capabilities.embeddings import stub
from ai_service.capabilities.tfidf import tfidf_scores


def test_chunk_text_matches_exactly_including_long_paragraphs_and_astral_characters():
    for case in golden("chunking")["chunkText"]:
        text = None if case["input"] is None else case["input"]
        assert chunk_text(text) == case["chunks"], repr(case["input"])[:60]


def test_structured_chunkers_match_exactly():
    g = golden("chunking")
    for case in g["chunkResume"]:
        assert chunk_resume(case["input"]) == case["chunks"]
    for case in g["chunkResumeVersion"]:
        assert chunk_resume_version(case["input"]) == case["chunks"]
    for case in g["chunkJob"]:
        assert chunk_job(case["input"]) == case["chunks"]


def test_chunk_lengths_of_every_resume(dataset):
    expected = golden("chunking")["resumeChunkCounts"]
    for r in dataset["resumes"]:
        assert [len(c["text"]) for c in chunk_text(r["text"])] == expected[r["id"]]


def test_tfidf_scores_match_within_tolerance_for_every_job(dataset):
    g = golden("tfidf")
    resumes = [(r["id"], r["text"]) for r in dataset["resumes"]]
    for job in dataset["jobs"]:
        for label, text in (("jobs", job["description"]), ("skillsQueries", f"{job['title']}: {', '.join(job['requiredSkills'])}")):
            actual = tfidf_scores(text, resumes)
            assert list(actual) == list(g[label][job["id"]])
            for rid, score in actual.items():
                assert score == approx(g[label][job["id"]][rid])
    assert tfidf_scores("", [("x", ""), ("y", "node")]) == golden("tfidf")["edge"]["empty"]
    assert tfidf_scores("node react", [("x", "node react")])["x"] == approx(g["edge"]["same"]["x"])


def test_stub_embedding_is_bit_identical():
    for case in golden("stub_embedding")["vectors"]:
        assert stub.embed(case["input"]) == case["vector"], repr(case["input"])[:60]

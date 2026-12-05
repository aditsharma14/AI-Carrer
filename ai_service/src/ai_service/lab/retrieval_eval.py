"""The retrieval evaluation (RAG-01) run against the PYTHON implementation: a port of backend/eval/suites/retrieval.js.

Five methods rank every resume for every query and are scored against the labels: keyword (share of the job's skills named in
the text), tfidf, bm25 (over resume chunks, best chunk per resume), embeddings (cosine, best chunk per resume) and hybrid
(bm25 and embeddings fused by reciprocal rank fusion). With the stub embedder the result must reproduce the committed
JavaScript baseline (`backend/eval/baselines`): tests/parity/test_retrieval_eval.py asserts it.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any

from ai_service.capabilities import ranking_metrics as m
from ai_service.capabilities import taxonomy
from ai_service.capabilities.chunking import chunk_text
from ai_service.capabilities.fusion import reciprocal_rank_fusion
from ai_service.capabilities.lexical import Doc, bm25_rank
from ai_service.capabilities.numeric import cosine
from ai_service.capabilities.tfidf import tfidf_scores

METHODS = ("keyword", "tfidf", "bm25", "embeddings", "hybrid")
EmbedMany = Callable[[Sequence[str], str], list[list[float]]]  # (texts, input_type) -> vectors


def keyword_scores(job: dict[str, Any], resumes: Sequence[dict[str, Any]]) -> dict[str, float]:
    """What a plain applicant-tracking filter does: the share of required skills whose name (or alias) appears in the text."""
    skills = taxonomy.skills()
    wanted = [[s, *skills[s]] for s in job["requiredSkills"]]
    wanted = [[n.lower() for n in names] for names in wanted]
    out: dict[str, float] = {}
    for r in resumes:
        text = r["text"].lower()
        hit = sum(1 for names in wanted if any(n in text for n in names))
        out[r["id"]] = hit / len(wanted)
    return out


def _complete(ids: Sequence[str], all_ids: Sequence[str]) -> list[str]:
    seen = set(ids)
    return [*ids, *sorted(i for i in all_ids if i not in seen)]


def _best_per_resume(scored: Sequence[tuple[str, float]], owner: dict[str, str]) -> list[str]:
    best: dict[str, float] = {}
    for chunk_id, score in scored:
        best.setdefault(owner[chunk_id], score)
    return list(best)


def run_retrieval(dataset: dict[str, Any], embed_many: EmbedMany) -> dict[str, Any]:
    resumes, jobs, relevance = dataset["resumes"], dataset["jobs"], dataset["relevance"]
    resume_ids = [r["id"] for r in resumes]

    chunks: list[Doc] = []
    owner: dict[str, str] = {}
    for r in resumes:
        for i, chunk in enumerate(chunk_text(r["text"])):
            cid = f"{r['id']}:{i}"
            chunks.append(Doc(cid, chunk["text"]))
            owner[cid] = r["id"]
    queries = []
    for job in jobs:
        queries.append({"id": f"{job['id']}:description", "kind": "description", "job": job, "text": job["description"]})
        queries.append(
            {"id": f"{job['id']}:skills", "kind": "skills", "job": job, "text": f"{job['title']}: {', '.join(job['requiredSkills'])}"}
        )

    chunk_vectors = embed_many([c.text for c in chunks], "document")
    query_vectors = embed_many([q["text"] for q in queries], "query")

    per_query: list[dict[str, Any]] = []
    for qi, q in enumerate(queries):
        grades = relevance[q["job"]["id"]]
        orders: dict[str, list[str]] = {}
        kw = keyword_scores(q["job"], resumes)
        orders["keyword"] = m.rank_by(resume_ids, lambda i, kw=kw: kw[i], lambda i: i)
        tf = tfidf_scores(q["text"], [(r["id"], r["text"]) for r in resumes])
        orders["tfidf"] = m.rank_by(resume_ids, lambda i, tf=tf: tf[i], lambda i: i)
        lexical = _best_per_resume(bm25_rank(q["text"], chunks), owner)
        orders["bm25"] = _complete(lexical, resume_ids)
        semantic_chunks = sorted(
            ((c.id, cosine(query_vectors[qi], chunk_vectors[i])) for i, c in enumerate(chunks)), key=lambda t: (-t[1], t[0])
        )
        semantic = _best_per_resume(semantic_chunks, owner)
        orders["embeddings"] = _complete(semantic, resume_ids)
        orders["hybrid"] = _complete([f.id for f in reciprocal_rank_fusion([lexical, semantic])], resume_ids)

        row: dict[str, Any] = {
            "id": q["id"],
            "jobId": q["job"]["id"],
            "kind": q["kind"],
            "relevant": sum(1 for g in grades.values() if g >= m.RELEVANT),
            "methods": {},
        }
        for method in METHODS:
            ranked = [grades[i] for i in orders[method]]
            row["methods"][method] = {
                "ndcg10": m.ndcg(ranked, 10),
                "recall5": m.recall_at(ranked, 5),
                "recall10": m.recall_at(ranked, 10),
                "recall20": m.recall_at(ranked, 20),
                "mrr": m.reciprocal_rank(ranked),
            }
        per_query.append(row)

    scorable = [q for q in per_query if q["relevant"] > 0]
    metrics: dict[str, float] = {}
    for method in METHODS:
        for key in ("ndcg10", "recall5", "recall10", "recall20", "mrr"):
            values = [q["methods"][method][key] for q in scorable if q["methods"][method][key] is not None]
            metrics[f"{method}.{key}"] = m.mean(values)
    return {"queries": len(per_query), "scorableQueries": len(scorable), "chunks": len(chunks), "metrics": metrics, "perQuery": per_query}

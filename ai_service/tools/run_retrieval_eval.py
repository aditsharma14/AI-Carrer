"""Run the retrieval evaluation on the Python implementation with a chosen embedding backend and save the figures.

  python tools/run_retrieval_eval.py --backend onnx     # all-MiniLM-L6-v2 on ONNX Runtime (downloads the model once)
  python tools/run_retrieval_eval.py --backend stub     # reproduces the committed JavaScript stub baseline

Writes docs/measurements/python-retrieval-<backend>-<date>.json. The ONNX figures and the earlier Ollama nomic-embed-text
figures (docs/measurements/retrieval-2026-12-04-ollama-nomic-embed-text.json, produced by the JavaScript evaluation) are different
models run by different implementations: they are reported side by side, never averaged or pooled. The lexical rows (keyword,
tfidf, bm25) do not depend on the embedder and are identical across runs.
"""

from __future__ import annotations

import argparse
import json
from datetime import date

from ai_service.capabilities.embeddings import make_embedder
from ai_service.lab.data import MEASUREMENTS, data_version, load_dataset
from ai_service.lab.retrieval_eval import METHODS, run_retrieval


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--backend", choices=["stub", "onnx"], default="onnx")
    args = ap.parse_args()
    embedder = make_embedder(args.backend)
    result = run_retrieval(load_dataset(), lambda texts, input_type: embedder.embed_many(list(texts), input_type))
    meta = {
        "implementation": "python (ai_service.lab.retrieval_eval)",
        "embedding": args.backend,
        "embedModel": embedder.model,
        "dataVersion": data_version(),
        "date": date.today().isoformat(),
    }
    out = {
        "meta": meta,
        "metrics": result["metrics"],
        "queries": result["queries"],
        "scorableQueries": result["scorableQueries"],
        "chunks": result["chunks"],
        "perQuery": result["perQuery"],
    }
    path = MEASUREMENTS / f"python-retrieval-{args.backend}-{out['meta']['date']}.json"
    path.write_text(json.dumps(out, indent=1) + "\n", encoding="utf8")
    print(f"{embedder.model}: {result['scorableQueries']} scorable queries, {result['chunks']} chunks -> {path.name}")
    metrics = result["metrics"]
    for method in METHODS:
        ndcg, recall, mrr = (metrics[f"{method}.{k}"] for k in ("ndcg10", "recall10", "mrr"))
        print(f"  {method:<11} ndcg10 {ndcg:.3f}  recall10 {recall:.3f}  mrr {mrr:.3f}")


if __name__ == "__main__":
    main()

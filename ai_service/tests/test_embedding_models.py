import copy

from ai_service.lab.embedding_models import compare_models, lexical_agreement, load_runs, verdict


def row(diff, low, high, p_holm):
    return {"diff": diff, "ci_low": low, "ci_high": high, "p_holm": p_holm}


def test_the_rule_for_saying_higher():
    assert verdict(row(0.05, 0.01, 0.09, 0.01)) == "onnx higher"
    assert verdict(row(-0.05, -0.09, -0.01, 0.01)) == "ollama higher"
    assert verdict(row(0.02, -0.03, 0.07, 0.5)) == "no difference distinguishable from noise"
    assert (
        verdict(row(0.016, 0.0, 0.048, 1.0)) == "no difference distinguishable from noise"
    )  # an interval touching zero is not excluding it
    assert "not claimed" in verdict(row(0.05, 0.01, 0.09, 0.2))  # excludes zero, fails the correction


def test_the_committed_runs_are_comparable_and_say_no_difference():
    runs = load_runs()
    assert lexical_agreement(runs)["agree"]
    rows = compare_models(runs, n_boot=300, n_perm=1000)
    assert len(rows) == 6 and all(r["verdict"] == "no difference distinguishable from noise" for r in rows)


def test_a_planted_difference_is_found_and_a_broken_pairing_is_noticed():
    runs = load_runs()
    better = copy.deepcopy(runs)
    for q in better["onnx"]["per_query"]:
        q["methods"]["embeddings"]["ndcg10"] = min(1.0, q["methods"]["embeddings"]["ndcg10"] + 0.2)
    found = {(r["method"], r["metric"]): r for r in compare_models(better, 500, 3000)}
    assert found[("embeddings", "ndcg10")]["verdict"] == "onnx higher"
    broken = copy.deepcopy(runs)
    broken["onnx"]["per_query"][0]["methods"]["bm25"]["ndcg10"] += 0.1
    assert not lexical_agreement(broken)["agree"]

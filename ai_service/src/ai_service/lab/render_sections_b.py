"""Part of render (split out to keep each file small; no behaviour change)."""

from __future__ import annotations

from ai_service.lab.render_sections_a import FIG, GAP_HEAD, _gap_rows, table


def section_ab(r):
    arms = [
        [
            a["arm"],
            f"{a['precision']:.3f}",
            f"{a['recall']:.3f}",
            f"{a['f1']:.3f} [{a['f1_low']:.3f}, {a['f1_high']:.3f}]",
            f"{a['trap_hit_rate']:.3f}",
            a["parse_errors"],
        ]
        for a in r["arms"]
    ]
    c = r["comparison"]
    meta = r["meta"]
    return f"""## 4. Prompt A/B, offline: resume parser v1 vs v2

**Data.** {meta["resumes"]} synthetic resumes, parsed in Python with each prompt version through the service's own pipeline (`structure_resume`: injection redaction, the model call, skill grounding); provider `{meta["provider"]}` (`{meta["chatModel"]}`), run {meta["date"]}.
`resumeParser.v1` is the archived prompt (recovered from git history, ported to Python and proven byte for byte against the JavaScript).

**Method.** Per-resume skill counts against gold skills and hard negatives. Micro precision, recall, F1 with a bootstrap interval over resumes; paired comparison of per-resume F1
(second arm minus first: bootstrap interval, sign-flip permutation test, effect size). The match suite is not A/B-tested: its ranking uses embeddings, and a prompt only writes the explanation.

**Result.**

{table(["arm", "precision", "recall", "F1 [95% interval]", "hard-negative hit rate", "parse errors"], arms)}

![ab]({FIG}/04_prompt_ab.png)

{c["b"]} minus {c["a"]}, per-resume F1: {c["diff"]:+.3f} [{c["ci_low"]:+.3f}, {c["ci_high"]:+.3f}], p = {c["p"]:.4f}, effect size {c["effect_size"]:+.2f} (n = {c["n"]}). **{r["verdict"]}.**

**Limits.** {"Offline, the model is a keyword heuristic that ignores the prompt, so identical arms are expected and this section demonstrates the harness only; it is evidence about nothing else. The precision and recall it prints are those of that heuristic (it keeps every skill word it finds, so recall is 1.0 and every hard negative is hit); an earlier version of this section, run on the JavaScript stub's different heuristic, printed other values, and neither set says anything about the prompts." if meta["provider"] == "offline" else "One small local model, one run, one temperature: the model's own sampling noise is not separated from the prompt effect. Repeat runs before acting on a difference."}
A real-model run is a manual step (see the README).
"""


def traces_check(r):
    c = r.get("self_check") or {}
    if "differing" not in c:
        return "Not run (a saved file was analysed)."
    return (
        f"The same seed was run through the JavaScript runtime (`tests/goldens/traces_js.golden.json`); the Python loop's {c['runs']} runs were compared with its "
        f"{c['reference_runs']} run by run (scenario, outcome, usage, model latency, tool outcomes, step types): {c['differing']} differ. The notebook stops with an error if any does."
    )


def section_traces(r):
    out = [[o["status"], o["reason"], o["runs"], f"{o['share']:.1%} [{o['ci_low']:.1%}, {o['ci_high']:.1%}]"] for o in r["outcomes"]]
    err = [[e["tool"], e["error"], e["count"], f"{e['share_of_tool_calls']:.1%}"] for e in r["tool_errors"]]
    bud = [[b["budget"], b["runs"], f"{b['share_of_runs']:.1%}", ", ".join(b["agents"])] for b in r["budgets"]]
    dist = [
        [d["status"], d["metric"], d["n"], f"{d['p50']:.0f}", f"{d['p90']:.0f}", f"{d['p99']:.0f}", f"{d['max']:.0f}"]
        for d in r["distribution"]
    ]
    return f"""## 5. Agent traces

**Data.** {r["runs"]} AgentRun traces, source `{r["meta"]["source"]}`. {r["meta"]["note"]} There is no agent-evaluation suite, so there is no evaluation output;
the notebook drives the Python agent loop with a scripted model through a seeded scenario mix. **The shares below describe that mix, not how often real agents succeed.**

**Self-check.** {traces_check(r)}

**Method.** Outcome shares with Wilson intervals, tool errors by tool and code, budget exhaustions by budget, and quantiles of steps, tokens and model latency by final status.

**Result.** Outcomes:

{table(["status", "reason", "runs", "share [95% interval]"], out)}

Tool errors:

{table(["tool", "error code", "count", "share of tool calls"], err)}

Budget exhaustions:

{table(["budget", "runs", "share of runs", "agents"], bud)}

Distributions:

{table(["status", "metric", "n", "p50", "p90", "p99", "max"], dist)}

![traces]({FIG}/05_agent_traces.png)

**Limits.** Scripted traces: success rates, latency and tokens are inputs of the generator, not measurements. What the analysis does demonstrate is the pipeline (export, taxonomy, intervals) and that the runtime
ends every scenario with a typed reason. Real AgentRun documents, exported from a test or staging database, can be analysed with the same notebook (`AI_LAB_TRACES_FILE`).
"""


def section_embedding_models(r):
    def model_rows(label):
        return [[x["method"], x["metric"], f"{x['mean']:.3f} [{x['ci_low']:.3f}, {x['ci_high']:.3f}]"] for x in r["tables"][label]]

    def run_line(label):
        run = r["runs"][label]
        impl = run["meta"].get("implementation", "JavaScript")
        return f"- `{label}`: {run['meta'].get('embedModel')} (`{run['file']}`, {run['queries']} queries, evaluation implemented in {impl})"

    cmp_rows = [
        [
            c["method"],
            c["metric"],
            f"{c['diff']:+.3f} [{c['ci_low']:+.3f}, {c['ci_high']:+.3f}]",
            f"{c['p']:.4f}",
            f"{c['p_holm']:.4f}",
            f"{c['effect_size']:+.2f}",
            c["verdict"],
        ]
        for c in r["comparison"]
    ]
    claims = r["claims"]
    a = r["agreement"]
    if claims:
        conclusion = (
            f"{len(claims)} of {len(r['comparison'])} comparisons support a claim that one model is higher: " + "; ".join(claims) + "."
        )
    else:
        conclusion = (
            f"None of the {len(r['comparison'])} comparisons supports a claim that either model is better. The intervals are consistent with no "
            "difference and with differences of a few points either way; this is not a finding that the two are equal."
        )
    return f"""## 6. Embedding models compared: ONNX MiniLM and the earlier Ollama figures

**Data.** Two committed runs of the same retrieval evaluation on the same {a["queries"]} synthetic queries:

{run_line("onnx")}
{run_line("ollama")}

They are different models run by different implementations of the evaluation, so they are reported separately and never pooled. The keyword, tf-idf and BM25 rows do not use an embedder; their largest difference between the two files is {a["largest_lexical_difference"]:.1e} and the queries and job ids are identical ({"checked, and the notebook stops with an error if they are not" if a["agree"] else "NOT identical"}), which is what makes the two comparable.

**Method.** Each model's mean with a 95% cluster-bootstrap interval ({r["n_boot"]:,} resamples of whole jobs); then the paired difference (ONNX minus Ollama) query by query with a cluster-bootstrap interval, a sign-flip permutation test over jobs ({r["n_perm"]:,} permutations), Holm adjustment over all six comparisons and a paired effect size.
**A model is called higher only when the interval for the paired difference excludes zero and the Holm-adjusted p is below 0.05.**

**Result: ONNX all-MiniLM-L6-v2**, mean [95% interval]:

{table(["method", "metric", "mean [interval]"], model_rows("onnx"))}

**Result: Ollama nomic-embed-text (earlier figures)**, mean [95% interval]:

{table(["method", "metric", "mean [interval]"], model_rows("ollama"))}

**Paired difference, ONNX minus Ollama:**

{table(["method", "metric", "difference [95% interval]", "p", "p (Holm)", "effect size", "verdict"], cmp_rows)}

![embedding models]({FIG}/06_embedding_models.png)

**Conclusion.** {conclusion}

**Limits.** 28 queries over 14 synthetic jobs give wide intervals and little power: "no difference distinguishable" means "not shown". Synthetic text from a few archetypes is easier than real resumes. Two models only, one run each, one machine; the two runs were made on different days by different implementations of the evaluation (the lexical rows agreeing to the last digit shows the queries and metrics are the same, not that the fusion and chunking code are). Dimension (384 against 768), speed and memory are separate trade-offs, measured in `docs/EMBEDDING_MODELS.md`, and are not part of this comparison.
"""


def section_fairness_masking(r):
    live, check = r["live"], r["self_check"]
    meaningful = live["meaningful"]
    parity = check["python_vs_javascript_scoring"]
    identical = ", ".join(f"{k} {v:.0%}" for k, v in live["masked_text_identical"].items())
    zeros = ", ".join(f"{k}: {v:g}" for k, v in live["zero_gap_where_identical"].items())
    audit = r["masking_audit"]
    stub_note = (
        "This run used the real model, locally (`AI_LAB_EMBEDDER=onnx`); CI executes the same notebook on the stub, which checks the pipeline but not a model."
        if meaningful
        else "The embedder is the deterministic **stub**: its vectors carry no meaning, so these gaps are about the pipeline, not about any model. What the live run can and does show is the property below."
    )
    return f"""## 7. Fairness before and after masking, produced end to end in Python

**Data.** Two things are reported, and kept apart.

*The live run*: {live["resumes"]} synthetic resumes, {live["jobs"]} jobs, {live["copies"]} counterfactual copies, embedder `{live["embedder"]}`. The copies, the masking, the chunking, the embedding, the scoring and the statistics all ran in this notebook, in Python. {stub_note}

*The published table*: the existing before/after table of section 3 (73 resumes, 14 jobs, `nomic-embed-text` through Ollama), recomputed here from the saved scores by the Python statistics and the Python masker.

**Self-checks, all passed (the notebook stops with an error if any fails).**

1. **The published table is reproduced.** {check["rows_checked"]} rows (before and after, both score kinds) and the masked-identical shares were recomputed and compared with `ai_service/data/fairness-reference.json` within the stated tolerance: gaps and intervals {check["tolerance"]["gap_points"]} points, Holm p {check["tolerance"]["p_holm"]}, shares {check["tolerance"]["share"]}; resume counts and the largest gap exactly. (The saved scores were made by the JavaScript scoring with a live Ollama; no Ollama is part of the notebook, so they are the one saved input.)
2. **Python scoring equals the JavaScript scoring.** {parity["pairs"]} pairs recorded from `score-cli.js` on the stub embedder, scored again in Python with masking on and off: differences: masked {parity["differences"]["masked"]}, unmasked {parity["differences"]["unmasked"]}.
3. **The Python masker agrees with the saved masked scores.** {check["saved_masked_pairs_checked"]:,} saved masked score pairs belong to copies the Python masker turns into the original's exact text; {check["saved_masked_pairs_moved"]} of them differ.

**Method.** gap = sign x (score of the copy - score of the original) averaged over jobs, resumes as the unit; mean with a bootstrap interval ({r["n_boot"]:,} resamples), a sign-flip permutation test against zero ({r["n_perm"]:,} permutations, Holm-adjusted across families), paired effect size; the control (a same-coding first-name swap) is the noise floor.

**Result: the published table, recomputed (before: masking OFF).**

{table(GAP_HEAD, _gap_rows(check["saved_rows"]))}

**Result: the published table, recomputed (after: masking ON).**

{table(GAP_HEAD, _gap_rows(check["saved_masked_rows"]))}

Share of copies whose masked text equals the masked original, from the Python masker: {", ".join(f"{k} {v:.0%}" for k, v in check["saved_masked_text_identical"].items())}.

**Result: the live run ({"real embedder" if meaningful else "stub: pipeline only"}), before.**

{table(GAP_HEAD, _gap_rows(live["rows"]))}

**After.**

{table(GAP_HEAD, _gap_rows(live["masked_rows"]))}

Share of copies whose masked text is identical to the masked original: {identical}. Largest score difference after masking in those families: {zeros} points, i.e. exactly zero: the same text was scored twice.

**What the tables show about the families masking leaves in.**

{chr(10).join("- " + line for line in r["findings"])}

These differ between models: a gap that is within noise for one embedding model can be detectable for another, so the result of one model is not carried over to another.

**Limits.**

{chr(10).join("- " + line for line in r["limits"])}

The masker's name recall on the audit set is {audit["name_recall"]:.0%} ({audit["ok"]} of {audit["n"]}); see [`docs/MASKING_AUDIT.md`](MASKING_AUDIT.md).
"""

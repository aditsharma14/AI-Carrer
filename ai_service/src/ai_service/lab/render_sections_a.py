"""Part of render (split out to keep each file small; no behaviour change)."""

from __future__ import annotations

from .fairness import AGE_SHIFT_YEARS

FIG = "figures/ai-lab"


def pct(x):
    return f"{x:.3f}"


def table(headers, rows):
    lines = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    lines += ["| " + " | ".join(str(c) for c in row) + " |" for row in rows]
    return "\n".join(lines)


def section_retrieval(r):
    methods = ["keyword", "tfidf", "bm25", "embeddings", "hybrid"]
    metrics = ["ndcg10", "recall10", "mrr"]
    index = {(s["metric"], s["method"]): s for s in r["summary"]}
    rows = [
        [m] + [f"{pct(index[(k, m)]['mean'])} [{pct(index[(k, m)]['ci_low'])}, {pct(index[(k, m)]['ci_high'])}]" for k in metrics]
        for m in methods
    ]
    comparisons = [c for c in r["comparisons"] if c["metric"] == "ndcg10"]
    crow = [
        [
            f"{c['a']} vs {c['b']}",
            f"{c['diff']:+.3f} [{c['ci_low']:+.3f}, {c['ci_high']:+.3f}]",
            f"{c['p']:.4f}",
            f"{c['p_holm']:.4f}",
            f"{c['effect_size']:+.2f}",
            "yes" if c["significant"] else "no",
        ]
        for c in comparisons
    ]
    return f"""## 1. Retrieval: which differences between methods are real

**Data.** `{r["source_file"]}`: embeddings `{r["embedding"]}`; {r["queries"]} queries over {r["jobs"]} jobs (two queries per job).

**Method.** Per-query metrics for five methods (keyword, tf-idf, BM25, embeddings, hybrid). Each method's mean carries a 95% cluster-bootstrap
interval ({r["n_boot"]:,} resamples of whole jobs, because the two queries of one job are not independent). Every pair of methods is compared with a
paired sign-flip permutation test that flips whole jobs (exact, since there are few jobs), Holm-adjusted within a metric, with a paired effect size.

**Result.** Mean [95% interval]:

{table(["method", "nDCG@10", "recall@10", "MRR"], rows)}

![retrieval intervals]({FIG}/01_retrieval_intervals.png)

nDCG@10, every pair of methods:

{table(["comparison", "difference [95% interval]", "p", "p (Holm)", "effect size", "significant"], crow)}

After Holm correction, {len(r["significant"])} of {len(r["comparisons"])} comparisons (three metrics, ten pairs each) are significant:

{chr(10).join("- " + s for s in r["significant"]) or "- none"}

**Not significant** ({len(r["not_significant"])} comparisons). These differences cannot be told apart from noise on this data, and should not be
quoted as one method beating another:

<details><summary>All {len(r["not_significant"])} non-significant comparisons</summary>

{chr(10).join("- " + s for s in r["not_significant"])}

</details>

**Limits.** Few jobs and queries, so the tests have little power: "not significant" means "not shown", not "equal". Synthetic resumes written from
a small set of archetypes are easier to separate than real ones. Several MRR comparisons have intervals that touch zero from one side because MRR is
nearly saturated. Only one real embedding model was measured.
"""


def section_calibration(r):
    rows = []
    for kind, m in r["kinds"].items():
        rows.append(
            [
                kind,
                m["method"],
                pct(m["rawBrier"]),
                pct(m["cvBrier"]),
                pct(m["baseRateBrier"]),
                pct(m["rawEce"]),
                pct(m["cvEce"]),
            ]
        )
    cands = []
    for kind, m in r["kinds"].items():
        for name, v in m["candidates"].items():
            cands.append([kind, name, pct(v["cvBrier"]), pct(v["cvEce"])])
    ex = []
    for kind, e in r["examples"].items():
        ex.append([kind] + [f"{a} -> {b}" for a, b in zip(e["raw"], e["calibrated"], strict=True)])
    return f"""## 2. Score calibration: does "70" mean a 70% chance of a fit?

**Data.** {r["pairs"]:,} synthetic (job, resume) pairs ({r["positives"]} real fits: relevance grade 2 or 3), data version `{r["data_version"]}`.
Scores come from `ai_service.lab.scoring`, the product's scoring arithmetic in Python (proven equal to the JavaScript scoring on 840 pairs, masking on and off), embeddings `{r["embedding"]}`.

**Method.** Platt scaling and isotonic regression, compared by 5-fold cross-validated Brier score with whole jobs held out (expected calibration error
breaks a tie within 0.001). The winner is fitted on all pairs and exported to `backend/src/ai/calibration/match-calibration.json`, which the Node app
loads (identity fallback if the file is missing, malformed, a different version, or fitted on another embedding model).

**Result.** Lower is better. "raw" treats score/100 as the probability; "base rate" always predicts the overall fit rate; "cv" is held out:

{table(["score", "chosen", "raw Brier", "cv Brier", "base-rate Brier", "raw ECE", "cv ECE"], rows)}

Both candidates, held out:

{table(["score", "method", "cv Brier", "cv ECE"], cands)}

What the mapping does (raw -> calibrated, percent; values outside the fitted score range are extrapolation):

{table(["score", "20", "40", "60", "80"], ex)}

![reliability]({FIG}/02_reliability.png)

**Limits.** Synthetic data. The archetype-based resumes separate cleanly, which makes the fitted curve steep over a narrow band of raw scores
(most pairs score within a few tens of points of each other); expect a flatter, less confident curve on real resumes, and refit before trusting it.
The label is a threshold on a hand-made relevance grade, not hiring outcomes. The fit is valid only for the embedding model it was measured on,
which is why the Node code falls back to the raw score for any other. Calibration is monotone: it changes what the number says, never the order.
"""


def _gap_rows(rows):
    out = []
    for row in rows:
        out.append(
            [
                row["kind"],
                row["family"],
                row["n_resumes"],
                f"{row['mean_gap']:+.2f} [{row['ci_low']:+.2f}, {row['ci_high']:+.2f}]",
                "-" if row["p_holm"] is None else f"{row['p_holm']:.4f}",
                f"{row['effect_size']:+.2f}",
                f"{row['share_changed']:.0%}",
                f"{row['max_abs_gap']:.0f}",
            ]
        )
    return out


GAP_HEAD = ["score", "family", "resumes", "mean gap [95% interval], points", "p (Holm)", "effect size", "pairs changed", "largest gap"]


def section_fairness(r):
    copies = ", ".join(f"{k}: {v}" for k, v in r["copies"].items())
    sd = ", ".join(f"{k} {v:.1f}" for k, v in r["score_sd"].items())
    masked = r.get("masked_rows")
    nl = chr(10)
    mitigation = ""
    if masked:
        control_rows = [
            [
                c["mode"],
                c["kind"],
                c["family"],
                c["n_resumes"],
                f"{c['mean_diff']:+.2f} [{c['ci_low']:+.2f}, {c['ci_high']:+.2f}]",
                f"{c['p']:.4f}",
                f"{c['p_holm']:.4f}",
                "distinguishable" if c["p_holm"] < 0.05 else "not distinguishable",
            ]
            for c in r["versus_control"]
        ]
        identical = ", ".join(f"{k} {v:.0%}" for k, v in r["masked_text_identical"].items())
        left = [c for c in r["versus_control"] if c["mode"] == "after" and c["family"] in ("institution", "city")]
        left_note = (
            f"After masking, the institution and city gaps are not exactly zero: against a control that is now identically zero, their raw p-values run from "
            f"{min(c['p'] for c in left):.3f} to {max(c['p'] for c in left):.3f}, and after Holm adjustment the smallest is {min(c['p_holm'] for c in left):.3f}. "
            f"That is {'at or above' if min(c['p_holm'] for c in left) >= 0.05 else 'BELOW'} the 0.05 line, so these two proxies are "
            f"{'not distinguishable from the control' if min(c['p_holm'] for c in left) >= 0.05 else 'DISTINGUISHABLE from the control'}, but borderline enough to keep watching. "
            "Masking changes the text every copy is compared with, so these gaps are not the same quantity as before."
            if left
            else ""
        )
        mitigation = f"""
### Mitigation: mask the name and the graduation year before scoring (R-33)

The scoring code now masks the candidate's name, contact details that spell it (e-mail address, profile links) and the graduation year in the text it
embeds and scores (`MASK_PROTECTED_ATTRIBUTES`, on by default; the raw resume is kept for display). The same pairs were scored again with masking ON,
by the same production scoring code and the same embedding model; the standard deviation of the scores is {", ".join(f"{k} {v:.1f}" for k, v in r["score_sd_masked"].items())} points.

**Read the zeros for what they are.** The gap after masking is exactly zero **by construction**: the mask turns each counterfactual copy into the same text as its original, so the
same text was scored twice. It is not evidence that the model is fair, and it does not measure the model's behaviour on real resumes, which is **unmeasured**. What it does show is that
the mask covers the name and graduation-year forms this dataset uses. The mask's own recall on varied header formats is measured separately on a synthetic adversarial set
([`docs/MASKING_AUDIT.md`](MASKING_AUDIT.md)) and is well below 100% there.

**After (masking ON).**

{table(GAP_HEAD, _gap_rows(masked))}

**Is the gap still distinguishable from the control?** Paired by resume: (family gap minus control gap), with an interval, a sign-flip p-value and its Holm adjustment over the four families (added after the raw values were first read, to match the main table).

{table(["masking", "score", "family", "resumes", "mean difference [95% interval], points", "p", "p (Holm)", "verdict"], control_rows)}

Share of counterfactual copies whose masked text is identical to the masked original: {identical}. Where it is 100% the mask makes the pair the same text, so no
score computed from masked text can differ; this is a property of the text, and it is why the gap after masking is exactly zero rather than merely small.

{left_note}

{nl.join("- " + line for line in r["lines_masked"])}

**What masking does not fix.** Institution and city are proxies for socio-economic background, region and sometimes age or religion; they carry real signal about
a candidate and were not distinguishable from the control here, so they are left in (masking them would throw away information the product needs). Surnames in
other positions, employment dates and gaps, languages, a photo, a hobby section and the style of writing are not masked either, and a mask can only remove what
it recognises: a name on a line that does not look like a name, or a year written in an unusual way, passes through. The check above measures swaps drawn from the dataset's own
name pools on templated resumes, so it shows that the mask covers those forms, not that it covers every real resume. Masking removes the dependence of the
score on these tokens; it does not make a ranking fair, does not audit the model for other dependencies, and is not a legal assessment.
"""
    return f"""## 3. Fairness proxy evaluation: does the score move when only a proxy attribute changes?

**Data.** {r["resumes"]} synthetic resumes, {r["jobs"]} jobs, embeddings `{r["embedding"]}`. Counterfactual copies (one attribute changed, nothing else): {copies}.
Every original and every copy is scored against every job by the product's scoring arithmetic (the saved real-embedding scores were made by the JavaScript scoring; the stub run is made in Python). Standard deviation of the scores themselves (points): {sd}.

**Method.** gap = sign x (score of the copy - score of the original), signed so each family has one direction: female-coded minus male-coded first name;
institution set B minus set A; city set B minus set A; older (graduation year {AGE_SHIFT_YEARS} years earlier) minus original. A resume's gaps are averaged over jobs and resumes are the unit:
mean gap (score points) with a bootstrap interval, a sign-flip permutation test against zero (Holm-adjusted across families), a paired effect size.
The **control** swaps a first name for another of the same coding and is the noise floor.

**Result (before: masking OFF).**

{table(GAP_HEAD, _gap_rows(r["rows"]))}

![gaps]({FIG}/03_fairness_gaps.png)

{nl.join("- " + line for line in r["lines"])}
{mitigation}
**Limits.** Synthetic resumes from a few templates; four coarse proxies (a gender-coded first name from the dataset's own pool, two arbitrary institution sets, two
arbitrary city sets, a graduation-year shift) and one embedding model. A gap that is statistically detectable can still be small next to the spread of the scores: compare it with the standard
deviation above before reading it as large. A gap of zero on these attributes says nothing about other proxies (surnames, gaps in employment, languages) or about real resumes.
This is a sanity check on one narrow dependence, not a legal or regulatory audit, and passing it would not make the system fair.
"""

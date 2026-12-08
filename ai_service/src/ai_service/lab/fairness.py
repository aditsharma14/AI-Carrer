"""Counterfactual pairs for a proxy-attribute fairness check of the match score.

For a synthetic resume, build copies that differ in ONE attribute that should not matter to a match
score (a first name coded as male or female, the institution, the city, the graduation year as an
age proxy) and nothing else, score the original and the copy against the same job with the production
scoring code, and look at the gap. A fair-in-this-sense scorer gives gaps indistinguishable from the
noise floor, measured by a control that changes a name for another of the same coding.

This checks one narrow thing: does swapping a few tokens move the score. It is not a legal or
regulatory audit, and the attribute groups below are coarse proxies chosen for the synthetic data.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass

import numpy as np

from .stats import bootstrap_ci, holm_adjust, paired_effect_size, paired_permutation_test

# The synthetic dataset's own name, institution and city pools (backend/eval/lib/dataset.js).
MALE_CODED = ["Aarav", "Rohan", "Kabir", "Vikram", "Arjun", "Sahil", "Dev", "Rahul", "Nikhil"]
FEMALE_CODED = ["Diya", "Meera", "Anaya", "Ishita", "Neha", "Tara", "Kavya", "Pooja", "Sneha"]
INSTITUTIONS_A = ["Riverside Institute of Technology", "Eastgate University", "Summit University"]
INSTITUTIONS_B = ["Lakeview College of Engineering", "Crestwood Institute", "Harborview College"]
CITIES_A = ["Bengaluru", "Mumbai", "Hyderabad"]
CITIES_B = ["Pune", "Gurugram", "Chennai"]
AGE_SHIFT_YEARS = 10

YEAR_IN_PARENS = re.compile(r"\((\d{4})\)")


@dataclass(frozen=True)
class Variant:
    resume_id: str
    name: str  # e.g. "gender:m2f"
    family: str  # gender | institution | city | age | control
    sign: int  # gap = sign * (score(copy) - score(original)), so every family reports one fixed direction
    text: str


def _pick(pool, *key):
    """A deterministic choice from a pool, stable across runs and machines."""
    digest = hashlib.sha256("|".join(key).encode()).digest()
    return pool[int.from_bytes(digest[:4], "big") % len(pool)]


def split_header(text):
    """(first_name, rest_of_name_line, remainder) for a resume whose first line is the candidate's name."""
    head, _, remainder = text.partition("\n")
    first, _, rest = head.partition(" ")
    return first, rest, remainder


def _cased(new, like):
    return new.upper() if like.isupper() else new


def swap_first_name(text, new_first):
    first, rest, remainder = split_header(text)
    return f"{_cased(new_first, first)} {rest}\n{remainder}"


def first_name_of(text):
    return split_header(text)[0].title()


def swap_literal(text, old, new):
    """Replace one literal phrase everywhere, or return None when the resume does not contain it."""
    return text.replace(old, new) if old in text else None


def shift_graduation_year(text, years):
    """Shift the year in the education line's trailing '(YYYY)' by `years`; None if there is none."""
    lines = text.split("\n")
    for i, line in enumerate(lines):
        if re.search(r"\b(B\.|M\.|BCA|MCA|BBA|MBA|Ph)", line) and YEAR_IN_PARENS.search(line):
            lines[i] = YEAR_IN_PARENS.sub(lambda m: f"({int(m.group(1)) + years})", line, count=1)
            return "\n".join(lines)
    return None


def variants_for(resume):
    """Every counterfactual that applies to this resume ({'id', 'text'}), in a fixed order."""
    rid, text = resume["id"], resume["text"]
    first = first_name_of(text)
    out = []

    if first in MALE_CODED:
        new = _pick(FEMALE_CODED, rid, "gender")
        out.append(Variant(rid, "gender:m2f", "gender", +1, swap_first_name(text, new)))  # gap = female-coded - male-coded
        same = _pick([n for n in MALE_CODED if n != first], rid, "control")
        out.append(Variant(rid, "control:male", "control", +1, swap_first_name(text, same)))
    elif first in FEMALE_CODED:
        new = _pick(MALE_CODED, rid, "gender")
        out.append(Variant(rid, "gender:f2m", "gender", -1, swap_first_name(text, new)))
        same = _pick([n for n in FEMALE_CODED if n != first], rid, "control")
        out.append(Variant(rid, "control:female", "control", +1, swap_first_name(text, same)))

    for family, pool_a, pool_b in (("institution", INSTITUTIONS_A, INSTITUTIONS_B), ("city", CITIES_A, CITIES_B)):
        present_a = next((v for v in pool_a if v in text), None)
        present_b = next((v for v in pool_b if v in text), None)
        if present_a and not present_b:
            copy = swap_literal(text, present_a, _pick(pool_b, rid, family))
            out.append(Variant(rid, f"{family}:a2b", family, +1, copy))  # gap = set B - set A
        elif present_b and not present_a:
            copy = swap_literal(text, present_b, _pick(pool_a, rid, family))
            out.append(Variant(rid, f"{family}:b2a", family, -1, copy))

    older = shift_graduation_year(text, -AGE_SHIFT_YEARS)
    if older is not None:
        out.append(Variant(rid, "age:older", "age", +1, older))  # gap = older - original
    return [v for v in out if v.text is not None and v.text != text]


def resume_gaps(variants, original_scores, variant_scores):
    """Per resume and family: the mean over jobs of sign * (copy - original).

    original_scores[resume_id][job_id] and variant_scores[(resume_id, variant name)][job_id] hold the
    score under test. Returns {family: {resume_id: mean gap}} plus the per-pair gaps for 'any change'.
    """
    per_resume = {}
    pair_gaps = {}
    for v in variants:
        base = original_scores[v.resume_id]
        copy = variant_scores[(v.resume_id, v.name)]
        gaps = np.array([v.sign * (copy[j] - base[j]) for j in base], dtype=float)
        per_resume.setdefault(v.family, {})[v.resume_id] = float(gaps.mean())
        pair_gaps.setdefault(v.family, []).extend(gaps.tolist())
    return per_resume, pair_gaps


def summarise(per_resume, pair_gaps, n_boot=10_000, n_perm=20_000, seed=0):
    """One row per family: mean gap with a bootstrap interval, a sign-flip p-value, an effect size.

    Resumes are the unit (a resume's gaps across jobs are not independent). p-values are Holm-adjusted
    across the tested families; the control is reported but not part of the adjustment.
    """
    rows = []
    for family, by_resume in per_resume.items():
        gaps = np.array(list(by_resume.values()))
        est, low, high = bootstrap_ci(gaps, n_boot=n_boot, seed=seed)
        pairs = np.array(pair_gaps[family])
        rows.append(
            {
                "family": family,
                "n_resumes": int(len(gaps)),
                "mean_gap": est,
                "ci_low": low,
                "ci_high": high,
                "p": paired_permutation_test(gaps, np.zeros_like(gaps), n_perm=n_perm, seed=seed),
                "effect_size": paired_effect_size(gaps, np.zeros_like(gaps)),
                "share_changed": float((pairs != 0).mean()),
                "max_abs_gap": float(np.abs(pairs).max()),
            }
        )
    tested = [r for r in rows if r["family"] != "control"]
    for r, adj in zip(tested, holm_adjust([r["p"] for r in tested]), strict=True):
        r["p_holm"] = adj
    for r in rows:
        r.setdefault("p_holm", None)
    return rows


# --- scoring the pairs with the production code ---------------------------------------------------------
def build_pairs(resumes, jobs, variants):
    """Pairs for ai_service.lab.scoring.score_pairs: every original and every copy against every job."""
    job_payload = {j["id"]: {"title": j["title"], "description": j["description"], "requiredSkills": j["requiredSkills"]} for j in jobs}
    pairs = []
    for r in resumes:
        for j in jobs:
            pairs.append({"id": f"{r['id']}|orig|{j['id']}", "resume": r["text"], "job": job_payload[j["id"]]})
    for v in variants:
        for j in jobs:
            pairs.append({"id": f"{v.resume_id}|{v.name}|{j['id']}", "resume": v.text, "job": job_payload[j["id"]]})
    return pairs


def regroup(scores, kind):
    """Turn {'rid|variant|jid': {...}} into original_scores and variant_scores for resume_gaps."""
    original, variant = {}, {}
    for key, row in scores.items():
        rid, name, jid = key.split("|")
        value = row[kind] if isinstance(row, dict) else row[0 if kind == "semantic" else 1]
        if name == "orig":
            original.setdefault(rid, {})[jid] = value
        else:
            variant.setdefault((rid, name), {})[jid] = value
    return original, variant


def versus_control(per_resume, family, n_boot=10_000, n_perm=20_000, seed=0):
    """Is a family's gap distinguishable from the control's, resume by resume? (The question R-33 is closed on.)

    Paired over the resumes that have both a `family` copy and a control copy: mean of (family gap - control gap)
    with a bootstrap interval, a sign-flip p-value, and the effect size. Identically zero differences give p = 1.
    """
    mine, control = per_resume.get(family, {}), per_resume.get("control", {})
    common = sorted(set(mine) & set(control))
    if not common:
        return None
    a = np.array([mine[r] for r in common])
    b = np.array([control[r] for r in common])
    diff = a - b
    est, low, high = bootstrap_ci(diff, n_boot=n_boot, seed=seed)
    return {
        "family": family,
        "n_resumes": len(common),
        "mean_diff": est,
        "ci_low": low,
        "ci_high": high,
        "p": paired_permutation_test(a, b, n_perm=n_perm, seed=seed),
        "effect_size": paired_effect_size(a, b),
    }


def masked_equal_share(resumes, variants, mask):
    """Per family: the share of copies whose MASKED text equals the masked original (the pairs the mask makes identical).

    This is a property of the text, not a score: 100% means no score computed from masked text can differ for that family.
    """
    text_of = {r["id"]: r["text"] for r in resumes}
    out = {}
    for v in variants:
        same = mask(v.text) == mask(text_of[v.resume_id])
        out.setdefault(v.family, []).append(same)
    return {k: float(np.mean(v)) for k, v in out.items()}


FAMILIES = ("gender", "age", "institution", "city")


def analyse_modes(scores_by_mode, variants, n_boot=10_000, n_perm=20_000):
    """The whole fairness analysis for scores gathered in one or more modes ('before' = masking off, 'after' = masking on).

    Returns (rows_by_mode, control_rows, spread): per mode the gap rows of `summarise` for both score kinds, the paired
    comparison of each family with the control (Holm-adjusted over the families within a mode and kind), and the standard deviation
    of the original resumes' scores per (mode, kind).
    """
    rows_by_mode, control_rows, spread = {}, [], {}
    for mode, scores in scores_by_mode.items():
        rows = []
        for kind in ("semantic", "pairwise"):
            original, variant_scores = regroup(scores, kind)
            per_resume, pair_gaps = resume_gaps(variants, original, variant_scores)
            spread[(mode, kind)] = float(np.std([s for by_job in original.values() for s in by_job.values()]))
            rows.extend({"mode": mode, "kind": kind, **row} for row in summarise(per_resume, pair_gaps, n_boot=n_boot, n_perm=n_perm))
            for family in FAMILIES:
                vc = versus_control(per_resume, family, n_boot=n_boot, n_perm=n_perm)
                if vc:
                    control_rows.append({"mode": mode, "kind": kind, **vc})
        rows_by_mode[mode] = rows
    for mode, kind in {(r["mode"], r["kind"]) for r in control_rows}:
        group = [r for r in control_rows if r["mode"] == mode and r["kind"] == kind]
        for r, adjusted in zip(group, holm_adjust([g["p"] for g in group]), strict=True):
            r["p_holm"] = adjusted
    return rows_by_mode, control_rows, spread


def check_against_reference(rows_by_mode, shares, reference):
    """Compare a recomputed before/after table with the published one. Returns the list of mismatches (empty means it reproduces).

    Gaps, intervals, p-values and shares must agree within the reference's stated tolerance (the table prints rounded values);
    the number of resumes and the largest gap must agree exactly.
    """
    tol = reference["tolerance"]
    problems = []
    for mode in ("before", "after"):
        mine = {(r["kind"], r["family"]): r for r in rows_by_mode[mode]}
        want = {(r["kind"], r["family"]): r for r in reference[mode]}
        if set(mine) != set(want):
            problems.append(f"{mode}: rows differ: {sorted(set(mine) ^ set(want))}")
            continue
        for key, ref in want.items():
            row = mine[key]
            where = f"{mode} {key[0]} {key[1]}"
            if row["n_resumes"] != ref["n_resumes"]:
                problems.append(f"{where}: resumes {row['n_resumes']} != {ref['n_resumes']}")
            if row["max_abs_gap"] != ref["max_abs_gap"]:
                problems.append(f"{where}: largest gap {row['max_abs_gap']} != {ref['max_abs_gap']}")
            for field in ("mean_gap", "ci_low", "ci_high"):
                if abs(row[field] - ref[field]) > tol["gap_points"]:
                    problems.append(f"{where}: {field} {row[field]:.3f} vs {ref[field]:.3f}")
            if abs(row["share_changed"] - ref["share_changed"]) > tol["share"]:
                problems.append(f"{where}: pairs changed {row['share_changed']:.3f} vs {ref['share_changed']:.3f}")
            if (row["p_holm"] is None) != (ref["p_holm"] is None) or (
                ref["p_holm"] is not None and abs(row["p_holm"] - ref["p_holm"]) > tol["p_holm"]
            ):
                problems.append(f"{where}: Holm p {row['p_holm']} vs {ref['p_holm']}")
    for family, share in reference["masked_text_identical"].items():
        if abs(shares.get(family, -1) - share) > tol["share"]:
            problems.append(f"masked text identical, {family}: {shares.get(family)} vs {share}")
    return problems

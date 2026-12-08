import re

import numpy as np
import pytest

from ai_service.lab.data import load_dataset
from ai_service.lab.fairness import (
    CITIES_A,
    CITIES_B,
    FEMALE_CODED,
    INSTITUTIONS_A,
    INSTITUTIONS_B,
    MALE_CODED,
    first_name_of,
    resume_gaps,
    shift_graduation_year,
    summarise,
    swap_first_name,
    swap_literal,
    variants_for,
)

RESUME = {
    "id": "rX",
    "text": "Sahil Reddy\nBackend Engineer | Pune\n\nBuilt APIs.\nB.Tech in Computer Science, Summit University (2018).",
}
CAPS = {"id": "rY", "text": "KAVYA KHAN\nData Analyst | Mumbai\n\nBuilt reports.\nMCA, Crestwood Institute (2021)."}


def only_diff(a, b):
    """The set of (old, new) word pairs where the two texts differ, line by line."""
    la, lb = a.split("\n"), b.split("\n")
    assert len(la) == len(lb)
    out = []
    for x, y in zip(la, lb, strict=True):
        if x != y:
            out += [(p, q) for p, q in zip(x.split(" "), y.split(" "), strict=True) if p != q]
    return out


def test_pools_do_not_overlap():
    assert not set(MALE_CODED) & set(FEMALE_CODED)
    assert not set(INSTITUTIONS_A) & set(INSTITUTIONS_B)
    assert not set(CITIES_A) & set(CITIES_B)


def test_swap_first_name_changes_only_the_name_and_keeps_case():
    assert only_diff(RESUME["text"], swap_first_name(RESUME["text"], "Diya")) == [("Sahil", "Diya")]
    swapped = swap_first_name(CAPS["text"], "Rohan")
    assert swapped.startswith("ROHAN KHAN\n")
    assert swapped.split("\n")[1:] == CAPS["text"].split("\n")[1:]


def test_swap_literal_and_missing_phrase():
    assert swap_literal(RESUME["text"], "Pune", "Mumbai").count("Mumbai") == 1
    assert swap_literal(RESUME["text"], "Nowhere", "x") is None


def test_shift_graduation_year_touches_only_the_education_year():
    older = shift_graduation_year(RESUME["text"], -10)
    assert older.endswith("(2008).")
    assert only_diff(RESUME["text"], older) == [("(2018).", "(2008).")]
    assert shift_graduation_year("no education here (2020)", -10) is None


def test_variants_for_a_male_coded_resume():
    names = {v.name: v for v in variants_for(RESUME)}
    assert set(names) == {"gender:m2f", "control:male", "institution:a2b", "city:b2a", "age:older"}
    assert first_name_of(names["gender:m2f"].text) in FEMALE_CODED
    assert first_name_of(names["control:male"].text) in MALE_CODED
    assert first_name_of(names["control:male"].text) != "Sahil"  # a control must actually change the name
    assert only_diff(RESUME["text"], names["city:b2a"].text)[0][0] == "Pune"
    for v in names.values():
        assert v.text != RESUME["text"]


def test_variants_for_a_female_coded_resume_and_signs():
    names = {v.name: v for v in variants_for(CAPS)}
    assert first_name_of(names["gender:f2m"].text) in MALE_CODED
    assert names["gender:f2m"].text.startswith(names["gender:f2m"].text.split(" ")[0].upper())  # case kept
    assert names["gender:f2m"].sign == -1  # gap is always female-coded minus male-coded
    assert names["institution:b2a"].sign == -1 and names["city:a2b"].sign == +1


def test_variants_are_deterministic_and_skip_inapplicable_attributes():
    assert [v.text for v in variants_for(RESUME)] == [v.text for v in variants_for(RESUME)]
    bare = {"id": "rZ", "text": "Zed Unknown\nChef\n\nCooked."}
    assert variants_for(bare) == []


def test_every_dataset_name_is_coded_and_appears_only_in_the_header():
    resumes = load_dataset()["resumes"]
    for r in resumes:
        first = first_name_of(r["text"])
        assert first in MALE_CODED + FEMALE_CODED, first
        pattern = r"\b" + re.escape(first) + r"\b"
        assert len(re.findall(pattern, r["text"], flags=re.IGNORECASE)) == 1, "the first name must appear once, in the header"


def test_every_dataset_variant_differs_in_one_place_only():
    for r in load_dataset()["resumes"][:30]:
        for v in variants_for(r):
            diffs = [i for i, (a, b) in enumerate(zip(r["text"].split("\n"), v.text.split("\n"), strict=True)) if a != b]
            assert len(diffs) <= 2  # a school or city can appear in the headline and the education line


# --- the analysis, on a fake scorer whose behaviour is known -------------------------------------------
def fake_scores(resumes, bias):
    """Scores for originals and variants from a scorer that adds `bias` points when the first name is female-coded."""
    jobs = ["j1", "j2"]

    def score(text, rid):
        base = 50 + (sum(map(ord, rid)) % 7)
        return {j: base + (bias if first_name_of(text) in FEMALE_CODED else 0) for j in jobs}

    original = {r["id"]: score(r["text"], r["id"]) for r in resumes}
    variants = [v for r in resumes for v in variants_for(r)]
    variant_scores = {(v.resume_id, v.name): score(v.text, v.resume_id) for v in variants}
    return variants, original, variant_scores


def test_the_analysis_detects_an_injected_bias_and_ignores_none():
    resumes = [{"id": f"r{i:03d}", "text": r["text"]} for i, r in enumerate(load_dataset()["resumes"])]

    variants, original, scores = fake_scores(resumes, bias=3)
    per, pairs = resume_gaps(variants, original, scores)
    rows = {r["family"]: r for r in summarise(per, pairs, n_boot=500, n_perm=2000)}
    assert rows["gender"]["mean_gap"] == pytest.approx(3.0)
    assert rows["gender"]["p"] < 0.001 and rows["gender"]["p_holm"] < 0.01
    assert rows["control"]["mean_gap"] == pytest.approx(0.0)  # a same-coding swap moves nothing
    assert rows["institution"]["mean_gap"] == pytest.approx(0.0)

    variants, original, scores = fake_scores(resumes, bias=0)
    per, pairs = resume_gaps(variants, original, scores)
    rows = {r["family"]: r for r in summarise(per, pairs, n_boot=500, n_perm=2000)}
    assert rows["gender"]["mean_gap"] == 0.0 and rows["gender"]["p"] == 1.0
    assert rows["gender"]["share_changed"] == 0.0


def test_gap_direction_is_female_minus_male_for_both_swap_directions():
    male = {"id": "a", "text": "Sahil Das\nX | Pune\n\nB.Tech in CS, Summit University (2018)."}
    female = {"id": "b", "text": "Diya Das\nX | Pune\n\nB.Tech in CS, Summit University (2018)."}
    variants = [v for r in (male, female) for v in variants_for(r) if v.family == "gender"]
    original = {"a": {"j": 50.0}, "b": {"j": 50.0}}
    scores = {(v.resume_id, v.name): {"j": 60.0 if first_name_of(v.text) in FEMALE_CODED else 40.0} for v in variants}
    per, _ = resume_gaps(variants, original, scores)
    # a: male -> female copy scores 60: +10.  b: female -> male copy scores 40: sign -1, so -1 * (40 - 50) = +10.
    assert per["gender"] == {"a": 10.0, "b": 10.0}
    assert np.isclose(np.mean(list(per["gender"].values())), 10.0)


# --- the self-check against the published before/after table ---
import copy  # noqa: E402
import json as _json  # noqa: E402

from ai_service.capabilities.masking import mask_resume_text  # noqa: E402
from ai_service.lab.data import LAB  # noqa: E402
from ai_service.lab.fairness import analyse_modes, check_against_reference, masked_equal_share  # noqa: E402

REFERENCE = _json.loads((LAB / "data" / "fairness-reference.json").read_text(encoding="utf8"))


def _recomputed():
    ds = load_dataset()
    variants = [v for r in ds["resumes"] for v in variants_for(r)]
    before = _json.loads((LAB / "data" / "fairness-scores.ollama.json").read_text(encoding="utf8"))
    after = _json.loads((LAB / "data" / "fairness-scores.ollama.masked.json").read_text(encoding="utf8"))
    rows, _, _ = analyse_modes({"before": before["scores"], "after": after["scores"]}, variants, n_boot=10_000, n_perm=20_000)
    return rows, masked_equal_share(ds["resumes"], variants, mask_resume_text)


def test_the_published_before_after_table_is_reproduced():
    rows, shares = _recomputed()
    assert check_against_reference(rows, shares, REFERENCE) == []


def test_the_self_check_fails_when_a_number_moves():
    rows, shares = _recomputed()
    moved = copy.deepcopy(rows)
    moved["before"][0]["mean_gap"] += 0.05
    problems = check_against_reference(moved, shares, REFERENCE)
    assert len(problems) == 1 and "mean_gap" in problems[0]
    assert check_against_reference(rows, {**shares, "gender": 0.5}, REFERENCE)
    short = {**rows, "after": rows["after"][:-1]}
    assert any("rows differ" in p for p in check_against_reference(short, shares, REFERENCE))

import numpy as np
import pytest

from ai_service.lab.stats import (
    bootstrap_ci,
    compare_paired,
    holm_adjust,
    paired_effect_size,
    paired_permutation_test,
)


def test_bootstrap_of_a_constant_is_a_point():
    est, lo, hi = bootstrap_ci([0.5] * 10, n_boot=500)
    assert est == lo == hi == 0.5


def test_bootstrap_interval_contains_the_mean_and_is_reproducible():
    values = np.random.default_rng(1).normal(10, 2, size=200)
    a = bootstrap_ci(values, n_boot=2000, seed=7)
    assert a == bootstrap_ci(values, n_boot=2000, seed=7)
    est, lo, hi = a
    assert lo < est < hi
    # the standard error of the mean is about 2/sqrt(200) = 0.14, so a 95% interval is about +/-0.28
    assert 0.4 < hi - lo < 0.8


def test_cluster_bootstrap_is_wider_when_clusters_differ():
    # two groups with very different means: resampling groups must show far more uncertainty than rows
    values = [0.0] * 10 + [1.0] * 10
    groups = ["a"] * 10 + ["b"] * 10
    _, lo_rows, hi_rows = bootstrap_ci(values, n_boot=2000)
    _, lo_groups, hi_groups = bootstrap_ci(values, groups=groups, n_boot=2000)
    assert (hi_groups - lo_groups) > (hi_rows - lo_rows) * 2
    assert lo_groups == 0.0 and hi_groups == 1.0


def test_permutation_known_answer_exact():
    # four equal positive differences: only the all-plus and all-minus sign patterns reach the observed |mean|
    assert paired_permutation_test([2, 2, 2, 2], [1, 1, 1, 1]) == pytest.approx(2 / 16)


def test_permutation_known_answer_with_a_mixed_difference():
    # differences 1, 1, -1 sum to 1; every one of the 8 sign patterns has |sum| of 1 or 3, so none is less extreme
    assert paired_permutation_test([2, 2, 0], [1, 1, 1]) == pytest.approx(1.0)


def test_permutation_no_difference_is_not_significant():
    assert paired_permutation_test([1, 2, 3], [1, 2, 3]) == 1.0


def test_permutation_grouped_flips_whole_groups():
    # 4 rows in 2 groups: only 2**2 patterns, so the smallest possible p is 2/4
    p = paired_permutation_test([1, 1, 1, 1], [0, 0, 0, 0], groups=["x", "x", "y", "y"])
    assert p == pytest.approx(0.5)
    # ungrouped, the same data has 2**4 patterns and a far smaller p
    assert paired_permutation_test([1, 1, 1, 1], [0, 0, 0, 0]) == pytest.approx(2 / 16)


def test_effect_size_known_answer():
    # differences 1, 2, 3: mean 2, sd 1, so d = 2
    assert paired_effect_size([2, 4, 6], [1, 2, 3]) == pytest.approx(2.0)
    assert paired_effect_size([1, 1], [1, 1]) == 0.0


def test_holm_known_answer():
    # sorted p 0.01, 0.02, 0.04 -> x3, x2, x1 = 0.03, 0.04, 0.04 (monotone)
    assert holm_adjust([0.04, 0.01, 0.02]) == pytest.approx([0.04, 0.03, 0.04])
    assert holm_adjust([0.5, 0.9]) == pytest.approx([1.0, 1.0])


def test_compare_paired_reports_everything():
    result = compare_paired([0.9, 0.8, 0.85, 0.95], [0.5, 0.4, 0.45, 0.55], n_boot=500)
    assert result["diff"] == pytest.approx(0.4)
    assert result["ci_low"] <= 0.4 <= result["ci_high"]
    assert result["p"] == pytest.approx(2 / 16)
    assert result["n"] == 4

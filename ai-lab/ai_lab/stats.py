"""Bootstrap confidence intervals and permutation tests.

The evaluation sets are small (14 jobs, 28 queries), and the two queries of a job are not independent
of each other, so everything here can resample or permute whole GROUPS (clusters) instead of single rows.
"""

from __future__ import annotations

from itertools import product

import numpy as np

EXACT_LIMIT = 16  # up to 2**16 sign patterns are enumerated; beyond that the test samples them


def _as_clusters(values, groups):
    values = np.asarray(values, dtype=float)
    if groups is None:
        return values, np.ones(len(values)), len(values)
    groups = np.asarray(groups)
    labels = sorted(set(groups.tolist()))
    sums = np.array([values[groups == g].sum() for g in labels])
    counts = np.array([(groups == g).sum() for g in labels], dtype=float)
    return sums, counts, len(labels)


def bootstrap_ci(values, groups=None, n_boot=10_000, alpha=0.05, seed=0):
    """Percentile bootstrap interval for the MEAN of `values`.

    With `groups`, whole groups are resampled (a cluster bootstrap), which keeps rows from the same
    group together and so does not understate the uncertainty. Returns (estimate, low, high).
    """
    values = np.asarray(values, dtype=float)
    if len(values) == 0:
        raise ValueError("bootstrap_ci needs at least one value")
    sums, counts, n = _as_clusters(values, groups)
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, n, size=(n_boot, n))
    means = sums[idx].sum(axis=1) / counts[idx].sum(axis=1)
    low, high = np.quantile(means, [alpha / 2, 1 - alpha / 2])
    return float(values.mean()), float(low), float(high)


def paired_permutation_test(a, b, groups=None, n_perm=20_000, seed=0):
    """Two-sided sign-flip permutation test that the mean of a - b is zero.

    Under the null the sign of each paired difference is arbitrary, so signs are flipped (together
    for rows of one group) and the share of flips whose |mean| is at least the observed one is the
    p-value. With few groups every flip is enumerated, so the answer is exact and repeatable.
    """
    diff = np.asarray(a, dtype=float) - np.asarray(b, dtype=float)
    sums, counts, n = _as_clusters(diff, groups)
    total = counts.sum()
    observed = abs(sums.sum()) / total
    if n <= EXACT_LIMIT:
        signs = np.array(list(product([-1.0, 1.0], repeat=n)))
    else:
        signs = np.random.default_rng(seed).choice([-1.0, 1.0], size=(n_perm, n))
    flipped = np.abs(signs @ sums) / total
    # the tolerance keeps an exact tie (the observed pattern itself) counted despite rounding
    return float((flipped >= observed - 1e-12).mean())


def paired_effect_size(a, b):
    """Cohen's d for paired samples (mean difference over the standard deviation of differences)."""
    diff = np.asarray(a, dtype=float) - np.asarray(b, dtype=float)
    sd = diff.std(ddof=1) if len(diff) > 1 else 0.0
    return float(diff.mean() / sd) if sd > 0 else 0.0


def holm_adjust(p_values):
    """Holm-Bonferroni adjusted p-values, in the order given."""
    p = np.asarray(p_values, dtype=float)
    order = np.argsort(p)
    adjusted = np.empty_like(p)
    running = 0.0
    for rank, i in enumerate(order):
        running = max(running, (len(p) - rank) * p[i])
        adjusted[i] = min(1.0, running)
    return adjusted.tolist()


def compare_paired(a, b, groups=None, n_boot=10_000, n_perm=20_000, seed=0):
    """Everything reported for one paired comparison of two methods on the same items."""
    a = np.asarray(a, dtype=float)
    b = np.asarray(b, dtype=float)
    est, low, high = bootstrap_ci(a - b, groups=groups, n_boot=n_boot, seed=seed)
    return {
        "mean_a": float(a.mean()),
        "mean_b": float(b.mean()),
        "diff": est,
        "ci_low": low,
        "ci_high": high,
        "p": paired_permutation_test(a, b, groups=groups, n_perm=n_perm, seed=seed),
        "effect_size": paired_effect_size(a, b),
        "n": int(len(a)),
    }


def wilson_interval(successes, n, z=1.96):
    """Wilson score interval for a proportion (well behaved for small n and for 0 or n successes)."""
    if n == 0:
        return (0.0, 1.0)
    p = successes / n
    denom = 1 + z**2 / n
    centre = (p + z**2 / (2 * n)) / denom
    half = z * np.sqrt(p * (1 - p) / n + z**2 / (4 * n**2)) / denom
    return (float(max(0.0, centre - half)), float(min(1.0, centre + half)))

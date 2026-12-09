import numpy as np
import pytest

from ai_service.lab.drift import drift_report


def _vecs(seed: int, n: int = 30, d: int = 16) -> list[list[float]]:
    return np.random.default_rng(seed).normal(size=(n, d)).tolist()


def test_identical_models_show_no_drift() -> None:
    v = _vecs(1)
    r = drift_report(v, v)
    assert r["cosine_shift"]["mean"] == pytest.approx(1.0)
    assert r["structure_spearman"] == pytest.approx(1.0)


def test_small_perturbation_is_small_drift_and_a_different_model_is_large() -> None:
    v = np.asarray(_vecs(1))
    noisy = (v + 0.05 * np.random.default_rng(2).normal(size=v.shape)).tolist()
    small = drift_report(v.tolist(), noisy)
    large = drift_report(v.tolist(), _vecs(3))
    assert small["cosine_shift"]["mean"] > 0.95 and small["structure_spearman"] > 0.9
    assert large["cosine_shift"]["mean"] < 0.3 and large["structure_spearman"] < 0.3


def test_different_dimensions_compare_structure_only() -> None:
    r = drift_report(_vecs(1, d=16), _vecs(1, d=8))
    assert r["cosine_shift"] is None and r["structure_spearman"] is not None


def test_mismatched_inputs_are_refused() -> None:
    with pytest.raises(ValueError):
        drift_report(_vecs(1, n=5), _vecs(1, n=6))

import json

import numpy as np
import pytest

from ai_service.lab.calibration import (
    calibrate_kind,
    choose_method,
    fit_isotonic,
    fit_platt,
    isotonic_predict,
    platt_predict,
    validate_calibration,
)
from ai_service.lab.metrics import brier_score, expected_calibration_error, reliability_table


def test_brier_known_answers():
    assert brier_score([1, 0], [1.0, 0.0]) == 0.0
    assert brier_score([1, 0], [0.0, 1.0]) == 1.0
    assert brier_score([1, 0, 1, 0], [0.5] * 4) == 0.25


def test_ece_known_answers():
    # perfectly calibrated: 80% predicted, 80% observed
    y = [1, 1, 1, 1, 0]
    assert expected_calibration_error(y, [0.8] * 5) == pytest.approx(0.0)
    # always says 100% but is right 80% of the time
    assert expected_calibration_error(y, [1.0] * 5) == pytest.approx(0.2)


def test_reliability_table_bins():
    rows = reliability_table([0, 1, 1], [0.05, 0.95, 0.99], n_bins=10)
    assert [r["n"] for r in rows] == [1, 2]
    assert rows[1]["observed"] == 1.0


def test_platt_recovers_a_known_logistic_curve():
    rng = np.random.default_rng(0)
    scores = rng.uniform(0, 100, 20000)
    truth = {"a": 0.08, "b": -4.0}
    y = (rng.uniform(size=scores.size) < platt_predict(truth, scores)).astype(int)
    fitted = fit_platt(scores, y)
    assert fitted["a"] == pytest.approx(0.08, abs=0.01)
    assert fitted["b"] == pytest.approx(-4.0, abs=0.4)


def test_isotonic_is_monotone_and_matches_a_step():
    scores = np.arange(100, dtype=float)
    y = (scores >= 50).astype(int)
    params = fit_isotonic(scores, y)
    pred = isotonic_predict(params, scores)
    assert np.all(np.diff(pred) >= 0)
    assert pred[0] == 0.0 and pred[-1] == 1.0
    assert all(0 <= v <= 1 for v in params["y"])


def test_choose_method_prefers_lower_brier_then_ece():
    assert choose_method({"platt": {"brier": 0.20, "ece": 0.1}, "isotonic": {"brier": 0.15, "ece": 0.3}}) == "isotonic"
    assert choose_method({"platt": {"brier": 0.1502, "ece": 0.05}, "isotonic": {"brier": 0.15, "ece": 0.3}}) == "platt"


def test_calibrate_kind_improves_on_a_badly_scaled_score():
    rng = np.random.default_rng(3)
    groups = np.repeat(np.arange(10), 60)
    scores = rng.uniform(50, 100, groups.size)  # a score that is always high
    y = (rng.uniform(size=scores.size) < (scores - 50) / 100).astype(int)
    model, _ = calibrate_kind(scores, y, groups)
    assert model["metrics"]["cvBrier"] < model["metrics"]["rawBrier"]
    assert model["metrics"]["cvEce"] < model["metrics"]["rawEce"]
    assert model["method"] in ("platt", "isotonic")


def _doc(**override):
    doc = {
        "schemaVersion": 1,
        "generatedAt": "2026-12-04",
        "dataVersion": "abc",
        "embedding": {"provider": "stub", "model": "stub"},
        "models": {
            "semantic": {
                "method": "platt",
                "params": {"a": 0.1, "b": -3},
                "metrics": {"n": 10, "cvBrier": 0.1, "cvEce": 0.1, "rawBrier": 0.2, "rawEce": 0.2},
            }
        },
    }
    doc.update(override)
    return doc


def test_validate_accepts_a_good_document_and_rejects_bad_ones():
    assert validate_calibration(_doc())
    for bad in (
        _doc(schemaVersion=2),
        _doc(models={}),
        _doc(embedding={"provider": "stub"}),
        _doc(models={"semantic": {"method": "magic", "params": {}, "metrics": {}}}),
        _doc(models={"semantic": {"method": "isotonic", "params": {"x": [2, 1], "y": [0, 1]}, "metrics": {}}}),
    ):
        with pytest.raises(ValueError):
            validate_calibration(bad)


def test_the_committed_calibration_file_matches_its_schema():
    from ai_service.lab.data import REPO

    path = REPO / "backend" / "src" / "ai" / "calibration" / "match-calibration.json"
    if not path.exists():
        pytest.skip("no calibration exported yet")
    assert validate_calibration(json.loads(path.read_text(encoding="utf8")))

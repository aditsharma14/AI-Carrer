from ai_service.lab.data import RELEVANT_GRADE, data_version, labeled_pairs, latest_retrieval_result, load_dataset


def test_dataset_shape_and_labels():
    ds = load_dataset()
    pairs = labeled_pairs(ds)
    assert len(pairs) == len(ds["jobs"]) * len(ds["resumes"])
    assert all(p["label"] == int(p["grade"] >= RELEVANT_GRADE) for p in pairs)
    assert len({p["id"] for p in pairs}) == len(pairs)


def test_data_version_is_stable():
    assert data_version() == data_version()
    assert len(data_version()) == 12


def test_latest_retrieval_result_has_real_embeddings():
    path, result = latest_retrieval_result()
    assert result["meta"]["embedding"] != "stub"
    assert result["retrieval"]["perQuery"]

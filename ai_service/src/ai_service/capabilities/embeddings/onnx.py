"""Sentence embeddings with ONNX Runtime: no PyTorch.

Why not torch (docs/adr/0013): a CPU torch wheel is several hundred MB and imports slowly, which on a free-tier host means a bigger
image, a longer cold start and more memory for a model this small. ONNX Runtime (about 15 MB) plus the `tokenizers` library (a few
MB) runs the same transformer from an exported graph. The model and its revision are pinned; the graph is downloaded on first use
(never at import, never in CI's default path) and loaded lazily and once, so /health stays fast.

Model: sentence-transformers/all-MiniLM-L6-v2 (384 dimensions, 22M parameters), mean pooling over the attention mask, L2-normalised,
inputs truncated to 256 tokens (the model's trained maximum).
"""

from __future__ import annotations

import os
import threading
from typing import Any

REPO = "sentence-transformers/all-MiniLM-L6-v2"
REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
MODEL_FILE = "onnx/model.onnx"
TOKENIZER_FILE = "tokenizer.json"
MAX_TOKENS = 256
DIMENSIONS = 384
MODEL_NAME = "all-MiniLM-L6-v2"


class OnnxEmbedder:
    backend = "onnx"
    model = f"{MODEL_NAME}@{REVISION[:7]}"
    dimensions = DIMENSIONS

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._session: Any = None
        self._tokenizer: Any = None

    @property
    def loaded(self) -> bool:
        return self._session is not None

    def _load(self) -> None:
        with self._lock:
            if self._session is not None:
                return
            import onnxruntime as ort
            from huggingface_hub import hf_hub_download
            from tokenizers import Tokenizer

            model_path = hf_hub_download(REPO, MODEL_FILE, revision=REVISION)
            tokenizer_path = hf_hub_download(REPO, TOKENIZER_FILE, revision=REVISION)
            tokenizer = Tokenizer.from_file(tokenizer_path)
            tokenizer.enable_truncation(max_length=MAX_TOKENS)
            tokenizer.enable_padding()
            options = ort.SessionOptions()
            options.intra_op_num_threads = int(os.environ.get("AI_SERVICE_ONNX_THREADS", "2"))
            self._tokenizer = tokenizer
            self._session = ort.InferenceSession(model_path, sess_options=options, providers=["CPUExecutionProvider"])

    def embed_many(self, texts: list[str], input_type: str = "document") -> list[list[float]]:
        if not texts:
            return []
        self._load()
        import numpy as np

        encoded = self._tokenizer.encode_batch(texts)
        ids = np.array([e.ids for e in encoded], dtype=np.int64)
        mask = np.array([e.attention_mask for e in encoded], dtype=np.int64)
        feeds = {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)}
        hidden = self._session.run(None, feeds)[0]  # (batch, tokens, 384)
        weights = mask[:, :, None].astype(np.float32)
        pooled = (hidden * weights).sum(axis=1) / np.clip(weights.sum(axis=1), 1e-9, None)
        norms = np.clip(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12, None)
        return [[float(x) for x in row] for row in (pooled / norms)]

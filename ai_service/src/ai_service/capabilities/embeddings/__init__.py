"""Embedding backends behind one interface: `stub` (default; deterministic, no model, what tests and CI use) and `onnx`
(a small sentence model on ONNX Runtime, loaded lazily). Selected by AI_SERVICE_EMBEDDING_BACKEND."""

from __future__ import annotations

from typing import Protocol

from ai_service.capabilities.embeddings import stub


class Embedder(Protocol):
    backend: str
    model: str
    dimensions: int

    @property
    def loaded(self) -> bool: ...

    def embed_many(self, texts: list[str], input_type: str = "document") -> list[list[float]]: ...


class StubEmbedder:
    backend = "stub"
    model = "stub"
    dimensions = stub.EMBEDDING_DIM
    loaded = True

    def embed_many(self, texts: list[str], input_type: str = "document") -> list[list[float]]:
        return stub.embed_many(texts)


def make_embedder(backend: str) -> Embedder:
    if backend == "stub":
        return StubEmbedder()
    if backend == "onnx":
        from ai_service.capabilities.embeddings.onnx import OnnxEmbedder

        return OnnxEmbedder()
    raise ValueError(f"unknown embedding backend '{backend}' (stub, onnx)")

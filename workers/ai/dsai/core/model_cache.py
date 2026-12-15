"""Lazy, process-wide model cache: each model is loaded once on first use and kept in memory."""

from __future__ import annotations

import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from dsai import paths
from dsai.core.registry import ModelEntry, Registry, is_downloaded, load_registry
from dsai.core.types import ModelNotDownloaded

Loader = Callable[[ModelEntry, Path], Any]


def onnx_loader(model: ModelEntry, root: Path) -> Any:
    """ONNX Runtime CPU session for the model's first .onnx file (external .onnx_data is found next to it)."""
    import onnxruntime as ort

    onnx_files = [f for f in model.files_for("server") if f.path.endswith(".onnx")]
    if not onnx_files:
        raise ValueError(f"{model.id} has no .onnx file for the server")
    options = ort.SessionOptions()
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    options.log_severity_level = 3  # errors only (some exports log harmless warnings)
    return ort.InferenceSession(str(onnx_files[0].local_path(root)), options, providers=["CPUExecutionProvider"])


class ModelCache:
    def __init__(self, registry: Registry | None = None, root: Path | None = None) -> None:
        self._registry = registry
        self._root = root
        self._items: dict[tuple[str, str], Any] = {}
        self._lock = threading.Lock()

    @property
    def registry(self) -> Registry:
        if self._registry is None:
            self._registry = load_registry()
        return self._registry

    @property
    def root(self) -> Path:
        return self._root or paths.models_dir()

    def available(self, model_id: str) -> bool:
        return is_downloaded(self.registry.get(model_id), "server", self.root)

    def get(self, model_id: str, loader: Loader = onnx_loader, key: str = "default") -> Any:
        """Loaded model object. Raises ModelNotDownloaded when the files are missing."""
        cache_key = (model_id, key)
        with self._lock:
            if cache_key in self._items:
                return self._items[cache_key]
            model = self.registry.get(model_id)
            if not is_downloaded(model, "server", self.root):
                raise ModelNotDownloaded(model_id)
            self.registry.check_license(model, allow_unverified=True)
            loaded = loader(model, self.root)
            self._items[cache_key] = loaded
            return loaded

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


_default: ModelCache | None = None


def default_cache() -> ModelCache:
    global _default
    if _default is None:
        _default = ModelCache()
    return _default

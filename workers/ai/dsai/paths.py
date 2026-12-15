"""Filesystem locations. Every path can be overridden with an environment variable."""

from __future__ import annotations

import os
from pathlib import Path

# workers/ai/dsai/paths.py -> repo root is three levels above this package.
REPO_ROOT = Path(__file__).resolve().parents[3]


def _env_path(name: str, default: Path) -> Path:
    value = os.environ.get(name)
    return Path(value).expanduser().resolve() if value else default


def registry_path() -> Path:
    """ai/models.registry.json"""
    return _env_path("DS_MODEL_REGISTRY", REPO_ROOT / "ai" / "models.registry.json")


def models_dir() -> Path:
    """Where model files live for the Python service (gitignored)."""
    return _env_path("DS_MODELS_DIR", REPO_ROOT / "models")


def web_models_dir() -> Path:
    """Where browser models are copied so Next.js serves them at /models/... (gitignored)."""
    return _env_path("DS_WEB_MODELS_DIR", REPO_ROOT / "apps" / "web" / "public" / "models")


def jobs_dir() -> Path:
    """Job inputs and results (local disk now, S3/MinIO later). Shared by the API and Celery workers."""
    return _env_path("DS_AI_JOBS_DIR", REPO_ROOT / ".data" / "ai-jobs")

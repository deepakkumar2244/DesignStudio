"""Wires the self-hosted AI package (workers/ai, `dsai`) into the API: job store + runner."""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

from dsai.core.model_cache import ModelCache, default_cache
from dsai.jobs import CeleryRunner, InlineRunner, JobRunner, JobState, JobStore

from app.core.config import Settings, get_settings


@dataclass
class AIService:
    store: JobStore
    runner: JobRunner
    cache: ModelCache
    allow_mock: bool


def build_ai_service(settings: Settings) -> AIService:
    store = JobStore()
    runner: JobRunner = CeleryRunner() if settings.ai_job_backend == "celery" else InlineRunner(store, settings.ai_inline_workers)
    return AIService(store=store, runner=runner, cache=default_cache(), allow_mock=settings.ai_allow_mock)


@lru_cache
def get_ai_service() -> AIService:
    return build_ai_service(get_settings())


def job_out(state: JobState) -> dict[str, object]:
    return {
        "id": state.id,
        "task": state.task,
        "tier": state.tier,
        "status": state.status.value,
        "progress": state.progress,
        "message": state.message,
        "error": state.error,
        "created_at": state.created_at,
        "updated_at": state.updated_at,
        "result_url": f"/ai/jobs/{state.id}/result" if state.status.value == "succeeded" else None,
        "meta": dict(state.meta or {}),
    }

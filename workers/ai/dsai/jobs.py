"""AI jobs: create, run, report progress, cancel.

State lives on disk in one folder per job (input.png, mask.png, params.json, state.json, result.png,
and a `cancel` flag file). The API and the workers share that folder, so the same code works with the
in-process runner (development, no Redis) and with Celery workers.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
import uuid
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any, Protocol

from dsai import paths, pipelines
from dsai.core import imageio
from dsai.core.model_cache import ModelCache, default_cache
from dsai.core.types import JobCancelled, ModelNotDownloaded, RunContext, Tier

JOB_ID = re.compile(r"^[0-9a-f]{32}$")
MAX_PARAMS_BYTES = 64 * 1024
_RETRIES = 100
_RETRY_SLEEP = 0.005


class JobStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"

    @property
    def finished(self) -> bool:
        return self in (JobStatus.SUCCEEDED, JobStatus.FAILED, JobStatus.CANCELLED)


class JobError(ValueError):
    """Invalid job request (unknown task, unavailable tier, bad image...)."""


class JobNotFound(KeyError):
    pass


@dataclass
class JobState:
    id: str
    task: str
    tier: str
    status: JobStatus
    progress: float = 0.0
    message: str = ""
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    meta: dict[str, Any] = field(default_factory=dict)

    def to_json(self) -> dict[str, Any]:
        data = asdict(self)
        data["status"] = self.status.value
        return data

    @classmethod
    def from_json(cls, data: Mapping[str, Any]) -> JobState:
        return cls(**{**data, "status": JobStatus(data["status"])})


class JobStore:
    """One folder per job under `root`."""

    def __init__(self, root: Path | None = None) -> None:
        self.root = root or paths.jobs_dir()
        self._lock = threading.Lock()

    def dir(self, job_id: str) -> Path:
        if not JOB_ID.match(job_id):
            raise JobNotFound(job_id)
        return self.root / job_id

    def _state_path(self, job_id: str) -> Path:
        return self.dir(job_id) / "state.json"

    def read(self, job_id: str) -> JobState:
        path = self._state_path(job_id)
        for attempt in range(_RETRIES):
            try:
                return JobState.from_json(json.loads(path.read_text(encoding="utf-8")))
            except FileNotFoundError:
                raise JobNotFound(job_id) from None
            except (PermissionError, json.JSONDecodeError):
                # Windows: the file is being replaced by another thread/process right now.
                if attempt == _RETRIES - 1:
                    raise
                time.sleep(_RETRY_SLEEP)
        raise AssertionError("unreachable")

    def write(self, state: JobState) -> None:
        state.updated_at = time.time()
        path = self._state_path(state.id)
        tmp = path.with_name(f"state.{uuid.uuid4().hex}.tmp")
        tmp.write_text(json.dumps(state.to_json()), encoding="utf-8")
        with self._lock:
            for attempt in range(_RETRIES):
                try:
                    os.replace(tmp, path)
                    return
                except PermissionError:
                    # Windows refuses to replace a file another reader has open; retry briefly.
                    if attempt == _RETRIES - 1:
                        tmp.unlink(missing_ok=True)
                        raise
                    time.sleep(_RETRY_SLEEP)

    def update(self, job_id: str, **changes: Any) -> JobState:
        state = self.read(job_id)
        if state.status.finished:
            return state
        for key, value in changes.items():
            setattr(state, key, value)
        self.write(state)
        return state

    def request_cancel(self, job_id: str) -> JobState:
        state = self.read(job_id)
        if not state.status.finished:
            (self.dir(job_id) / "cancel").touch()
            if state.status == JobStatus.QUEUED:
                state.status = JobStatus.CANCELLED
                state.message = "Cancelled"
                self.write(state)
        return state

    def is_cancelled(self, job_id: str) -> bool:
        return (self.dir(job_id) / "cancel").exists()

    def result_path(self, job_id: str) -> Path:
        return self.dir(job_id) / "result.png"

    def delete(self, job_id: str) -> None:
        shutil.rmtree(self.dir(job_id), ignore_errors=True)

    def purge(self, older_than_s: float = 24 * 3600) -> int:
        """Delete finished jobs older than the limit. Returns how many were deleted."""
        if not self.root.is_dir():
            return 0
        cutoff = time.time() - older_than_s
        count = 0
        for d in self.root.iterdir():
            if not JOB_ID.match(d.name):
                continue
            try:
                state = self.read(d.name)
            except (JobNotFound, ValueError, KeyError):
                continue
            if state.status.finished and state.updated_at < cutoff:
                self.delete(d.name)
                count += 1
        return count


def create_job(
    store: JobStore,
    task: str,
    tier: str,
    image: bytes,
    mask: bytes | None = None,
    params: Mapping[str, Any] | None = None,
    cache: ModelCache | None = None,
    allow_mock: bool = True,
    reference: bytes | None = None,
) -> JobState:
    """Validate the request and write the job folder. Does not start it."""
    try:
        spec = pipelines.get(task)
    except KeyError as exc:
        raise JobError(str(exc)) from None
    if spec.mock and not allow_mock:
        raise JobError(f"{task!r} is a development placeholder")
    try:
        tier_enum = Tier(tier)
    except ValueError:
        raise JobError(f"Unknown tier {tier!r}; use fast, best or generate") from None
    if tier_enum not in spec.tiers:
        raise JobError(f"{task!r} has no {tier!r} tier")
    if not spec.tier_available(tier_enum, cache or default_cache()):
        missing = ", ".join(spec.models.get(tier_enum, ()))
        raise JobError(f"The {tier!r} tier needs a model that is not downloaded yet: {missing}")
    if spec.needs_mask and mask is None:
        raise JobError(f"{task!r} needs a mask")
    if spec.needs_reference and reference is None:
        raise JobError(f"{task!r} needs a second image (reference)")
    params = dict(params or {})
    params_json = json.dumps(params)
    if len(params_json) > MAX_PARAMS_BYTES:
        raise JobError("params are too large")
    try:
        img = imageio.decode(image)
        if mask is not None:
            m = imageio.decode_mask(mask)
            if m.shape[:2] != img.shape[:2]:
                raise JobError(f"mask size {m.shape[1]}x{m.shape[0]} differs from image size {img.shape[1]}x{img.shape[0]}")
        ref = imageio.decode(reference) if reference is not None else None
    except imageio.ImageDecodeError as exc:
        raise JobError(str(exc)) from None

    job_id = uuid.uuid4().hex
    d = store.dir(job_id)
    d.mkdir(parents=True)
    (d / "input.png").write_bytes(imageio.encode_png(img))
    if mask is not None:
        (d / "mask.png").write_bytes(mask)
    if ref is not None:
        (d / "reference.png").write_bytes(imageio.encode_png(ref))
    (d / "params.json").write_text(params_json, encoding="utf-8")
    state = JobState(id=job_id, task=task, tier=tier_enum.value, status=JobStatus.QUEUED, message="Queued")
    store.write(state)
    return state


def execute_job(job_id: str, store: JobStore | None = None, min_progress_interval: float = 0.1) -> JobState:
    """Run a queued job to the end. Safe to call from a thread or a Celery worker."""
    store = store or JobStore()
    state = store.read(job_id)
    if state.status.finished:
        return state
    if store.is_cancelled(job_id):
        state.status, state.message = JobStatus.CANCELLED, "Cancelled"
        store.write(state)
        return state
    d = store.dir(job_id)
    state.status, state.message, state.progress = JobStatus.RUNNING, "Starting", 0.0
    store.write(state)
    last = 0.0

    def progress(fraction: float, message: str) -> None:
        nonlocal last
        now = time.monotonic()
        if fraction < 1.0 and now - last < min_progress_interval:
            return
        last = now
        store.update(job_id, progress=round(fraction, 4), message=message)

    ctx = RunContext(progress=progress, is_cancelled=lambda: store.is_cancelled(job_id))
    try:
        spec = pipelines.get(state.task)
        image = imageio.read(d / "input.png")
        mask_path = d / "mask.png"
        mask = imageio.decode_mask(mask_path.read_bytes()) if mask_path.exists() else None
        params = json.loads((d / "params.json").read_text(encoding="utf-8"))
        ref_path = d / "reference.png"
        ctx.reference = imageio.read(ref_path) if ref_path.exists() else None
        result = spec.run(image, mask, params, Tier(state.tier), ctx)
        if store.is_cancelled(job_id):
            raise JobCancelled()
        imageio.write_png(store.result_path(job_id), result.image)
        if result.mask is not None:
            (d / "result_mask.png").write_bytes(imageio.encode_mask_png(result.mask))
        state = store.read(job_id)
        state.status, state.progress, state.message, state.meta = JobStatus.SUCCEEDED, 1.0, "Done", dict(result.meta)
    except JobCancelled:
        state = store.read(job_id)
        state.status, state.message = JobStatus.CANCELLED, "Cancelled"
    except ModelNotDownloaded as exc:
        state = store.read(job_id)
        state.status, state.error, state.message = JobStatus.FAILED, str(exc), "Model missing"
    except Exception as exc:  # noqa: BLE001 - report any pipeline failure to the user instead of crashing the worker
        state = store.read(job_id)
        state.status, state.error, state.message = JobStatus.FAILED, f"{type(exc).__name__}: {exc}", "Failed"
    store.write(state)
    return state


class JobRunner(Protocol):
    def submit(self, job_id: str) -> None: ...


class InlineRunner:
    """Runs jobs in a background thread of this process (development without Redis/Celery)."""

    def __init__(self, store: JobStore, workers: int = 1) -> None:
        self.store = store
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="dsai-job")

    def submit(self, job_id: str) -> None:
        self._pool.submit(execute_job, job_id, self.store)

    def shutdown(self) -> None:
        self._pool.shutdown(wait=True, cancel_futures=False)


class CeleryRunner:
    """Sends jobs to Celery workers (`celery -A dsai.celery_app worker`)."""

    def submit(self, job_id: str) -> None:
        from dsai.celery_app import run_job

        run_job.apply_async(args=[job_id], task_id=job_id)

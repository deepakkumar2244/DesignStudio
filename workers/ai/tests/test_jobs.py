from __future__ import annotations

import threading
import time
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from dsai import jobs, pipelines
from dsai.core import imageio
from dsai.core.model_cache import ModelCache
from dsai.core.registry import load_registry
from dsai.core.types import Image, Mask, ModelNotDownloaded, PipelineResult, RunContext, Tier


@pytest.fixture
def store(tmp_path: Path) -> jobs.JobStore:
    return jobs.JobStore(tmp_path / "jobs")


@pytest.fixture
def png() -> bytes:
    img = np.zeros((32, 48, 3), np.uint8)
    img[..., 1] = 120
    return imageio.encode_png(img)


def _wait(store: jobs.JobStore, job_id: str, timeout: float = 5.0) -> jobs.JobState:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        state = store.read(job_id)
        if state.status.finished:
            return state
        time.sleep(0.01)
    raise AssertionError("job did not finish")


def test_mock_job_lifecycle(store: jobs.JobStore, png: bytes) -> None:
    state = jobs.create_job(store, "mock", "fast", png, params={"steps": 3})
    assert state.status == jobs.JobStatus.QUEUED
    final = jobs.execute_job(state.id, store, min_progress_interval=0)
    assert final.status == jobs.JobStatus.SUCCEEDED and final.progress == 1.0
    assert final.meta == {"tier": "fast", "mock": True}
    out = imageio.read(store.result_path(state.id))
    assert out.shape == (32, 48, 3)
    assert not np.array_equal(out, imageio.decode(png))


def test_mask_limits_the_change(store: jobs.JobStore, png: bytes) -> None:
    m = np.zeros((32, 48), np.float32)
    m[:, :10] = 1.0
    state = jobs.create_job(store, "mock", "best", png, mask=imageio.encode_mask_png(m))
    jobs.execute_job(state.id, store)
    out = imageio.read(store.result_path(state.id))
    assert np.array_equal(out[:, 30:], imageio.decode(png)[:, 30:])


@pytest.mark.parametrize(
    ("task", "tier", "message"),
    [("nope", "fast", "Unknown AI task"), ("mock", "ultra", "Unknown tier")],
)
def test_invalid_requests(store: jobs.JobStore, png: bytes, task: str, tier: str, message: str) -> None:
    with pytest.raises(jobs.JobError, match=message):
        jobs.create_job(store, task, tier, png)


def test_bad_image_and_mask_size(store: jobs.JobStore, png: bytes) -> None:
    with pytest.raises(jobs.JobError, match="supported image"):
        jobs.create_job(store, "mock", "fast", b"not an image")
    wrong = imageio.encode_mask_png(np.zeros((5, 5), np.float32))
    with pytest.raises(jobs.JobError, match="differs"):
        jobs.create_job(store, "mock", "fast", png, mask=wrong)


def test_mock_can_be_disabled(store: jobs.JobStore, png: bytes) -> None:
    with pytest.raises(jobs.JobError, match="placeholder"):
        jobs.create_job(store, "mock", "fast", png, allow_mock=False)


def test_cancel_queued_job(store: jobs.JobStore, png: bytes) -> None:
    state = jobs.create_job(store, "mock", "fast", png)
    assert store.request_cancel(state.id).status == jobs.JobStatus.CANCELLED
    assert jobs.execute_job(state.id, store).status == jobs.JobStatus.CANCELLED
    assert not store.result_path(state.id).exists()


def test_cancel_running_job(store: jobs.JobStore, png: bytes) -> None:
    state = jobs.create_job(store, "mock", "fast", png, params={"steps": 200, "delay": 0.01})
    runner = jobs.InlineRunner(store)
    runner.submit(state.id)
    end = time.monotonic() + 5
    while store.read(state.id).status != jobs.JobStatus.RUNNING and time.monotonic() < end:
        time.sleep(0.005)
    store.request_cancel(state.id)
    final = _wait(store, state.id)
    runner.shutdown()
    assert final.status == jobs.JobStatus.CANCELLED
    assert not store.result_path(state.id).exists()


def _failing(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    if params.get("missing"):
        raise ModelNotDownloaded("lama")
    raise RuntimeError("boom")


@pytest.fixture
def failing_pipeline() -> Any:
    spec = pipelines.PipelineSpec(task="test-failing", title="t", run=_failing, tiers=(Tier.FAST,))
    pipelines._REGISTRY[spec.task] = spec
    yield spec
    del pipelines._REGISTRY[spec.task]


def test_pipeline_errors_are_reported(store: jobs.JobStore, png: bytes, failing_pipeline: Any) -> None:
    s1 = jobs.create_job(store, "test-failing", "fast", png)
    r1 = jobs.execute_job(s1.id, store)
    assert r1.status == jobs.JobStatus.FAILED and r1.error == "RuntimeError: boom"
    s2 = jobs.create_job(store, "test-failing", "fast", png, params={"missing": True})
    r2 = jobs.execute_job(s2.id, store)
    assert r2.status == jobs.JobStatus.FAILED and "download_models.py lama" in (r2.error or "")


def test_tier_without_downloaded_model_is_refused(store: jobs.JobStore, png: bytes, tmp_path: Path) -> None:
    spec = pipelines.PipelineSpec(task="test-needs-model", title="t", run=_failing, tiers=(Tier.FAST, Tier.BEST), models={Tier.BEST: ("lama",)})
    pipelines._REGISTRY[spec.task] = spec
    try:
        empty_cache = ModelCache(load_registry(), root=tmp_path / "no-models")
        with pytest.raises(jobs.JobError, match="not downloaded"):
            jobs.create_job(store, spec.task, "best", png, cache=empty_cache)
        jobs.create_job(store, spec.task, "fast", png, cache=empty_cache)  # tier 0 always works
    finally:
        del pipelines._REGISTRY[spec.task]


def test_job_ids_cannot_escape_the_jobs_folder(store: jobs.JobStore) -> None:
    for bad in ("../x", "..", "abc", "A" * 32):
        with pytest.raises(jobs.JobNotFound):
            store.read(bad)


def test_purge_removes_old_finished_jobs(store: jobs.JobStore, png: bytes) -> None:
    state = jobs.create_job(store, "mock", "fast", png)
    jobs.execute_job(state.id, store)
    assert store.purge(older_than_s=3600) == 0
    assert store.purge(older_than_s=-1) == 1
    assert not store.dir(state.id).exists()


def test_concurrent_state_writes_do_not_corrupt(store: jobs.JobStore, png: bytes) -> None:
    state = jobs.create_job(store, "mock", "fast", png)
    errors: list[BaseException] = []

    def spam() -> None:
        try:
            for i in range(50):
                store.update(state.id, progress=i / 50)
        except BaseException as exc:  # noqa: BLE001 - collected and asserted below
            errors.append(exc)

    threads = [threading.Thread(target=spam) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert errors == []
    assert store.read(state.id).status == jobs.JobStatus.QUEUED

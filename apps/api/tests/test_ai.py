from __future__ import annotations

import time
from collections.abc import Iterator
from pathlib import Path

import numpy as np
import pytest
from dsai.core import imageio
from dsai.core.model_cache import ModelCache
from dsai.core.registry import load_registry
from dsai.jobs import InlineRunner, JobStore
from fastapi.testclient import TestClient

from app.main import app
from app.services.ai_jobs import AIService, get_ai_service


@pytest.fixture
def service(tmp_path: Path) -> Iterator[AIService]:
    store = JobStore(tmp_path / "jobs")
    runner = InlineRunner(store)
    svc = AIService(store=store, runner=runner, cache=ModelCache(load_registry(), root=tmp_path / "models"), allow_mock=True)
    app.dependency_overrides[get_ai_service] = lambda: svc
    yield svc
    app.dependency_overrides.clear()
    runner.shutdown()


@pytest.fixture
def client(service: AIService) -> TestClient:
    return TestClient(app)


def _png(h: int = 24, w: int = 32) -> bytes:
    img = np.zeros((h, w, 3), np.uint8)
    img[..., 2] = 200
    return imageio.encode_png(img)


def _wait(client: TestClient, job_id: str) -> dict[str, object]:
    end = time.monotonic() + 10
    while time.monotonic() < end:
        body = client.get(f"/ai/jobs/{job_id}").json()
        if body["status"] in ("succeeded", "failed", "cancelled"):
            return body
        time.sleep(0.02)
    raise AssertionError("job did not finish")


def test_models_lists_registry_with_licenses(client: TestClient) -> None:
    res = client.get("/ai/models")
    assert res.status_code == 200
    models = {m["id"]: m for m in res.json()}
    assert models["lama"]["license"] == "Apache-2.0"
    assert models["lama"]["downloadedOnServer"] is False  # empty tmp models dir
    assert models["mediapipe-selfie-multiclass"]["licenseStatus"] == "check"


def test_pipelines_report_tier_availability(client: TestClient) -> None:
    res = client.get("/ai/pipelines")
    mock = next(p for p in res.json() if p["task"] == "mock")
    assert {t["tier"] for t in mock["tiers"]} == {"fast", "best", "generate"}
    assert all(t["available"] for t in mock["tiers"])


def test_job_lifecycle_and_result(client: TestClient) -> None:
    res = client.post("/ai/jobs", data={"task": "mock", "tier": "best", "params": '{"steps": 2}'}, files={"image": ("in.png", _png(), "image/png")})
    assert res.status_code == 202, res.text
    job = res.json()
    assert job["status"] in ("queued", "running") and job["resultUrl"] is None
    done = _wait(client, job["id"])
    assert done["status"] == "succeeded" and done["progress"] == 1.0
    result = client.get(str(done["resultUrl"]))
    assert result.status_code == 200 and result.headers["content-type"] == "image/png"
    assert imageio.decode(result.content).shape == (24, 32, 3)


def test_job_with_mask(client: TestClient) -> None:
    mask = np.zeros((24, 32), np.float32)
    mask[:, :8] = 1
    res = client.post(
        "/ai/jobs",
        data={"task": "mock"},
        files={"image": ("in.png", _png(), "image/png"), "mask": ("m.png", imageio.encode_mask_png(mask), "image/png")},
    )
    assert _wait(client, res.json()["id"])["status"] == "succeeded"


def test_cancel(client: TestClient) -> None:
    res = client.post("/ai/jobs", data={"task": "mock", "params": '{"steps": 500, "delay": 0.01}'}, files={"image": ("in.png", _png(), "image/png")})
    job_id = res.json()["id"]
    cancelled = client.delete(f"/ai/jobs/{job_id}")
    assert cancelled.status_code == 200
    assert _wait(client, job_id)["status"] == "cancelled"
    assert client.get(f"/ai/jobs/{job_id}/result").status_code == 409


def test_websocket_streams_until_finished(client: TestClient) -> None:
    res = client.post("/ai/jobs", data={"task": "mock", "params": '{"steps": 3, "delay": 0.05}'}, files={"image": ("in.png", _png(), "image/png")})
    job_id = res.json()["id"]
    states: list[str] = []
    with client.websocket_connect(f"/ai/jobs/{job_id}/ws") as ws:
        while True:
            msg = ws.receive_json()
            states.append(msg["status"])
            if msg["status"] in ("succeeded", "failed", "cancelled"):
                break
    assert states[-1] == "succeeded"


@pytest.mark.parametrize(
    ("data", "files", "code"),
    [
        ({"task": "nope"}, {"image": ("a.png", _png(), "image/png")}, 422),
        ({"task": "mock", "tier": "ultra"}, {"image": ("a.png", _png(), "image/png")}, 422),
        ({"task": "mock", "params": "[1]"}, {"image": ("a.png", _png(), "image/png")}, 422),
        ({"task": "mock", "params": "{bad"}, {"image": ("a.png", _png(), "image/png")}, 422),
        ({"task": "mock"}, {"image": ("a.png", b"not an image", "image/png")}, 422),
        ({"task": "mock"}, {}, 422),
    ],
)
def test_invalid_job_requests(client: TestClient, data: dict[str, str], files: dict[str, tuple[str, bytes, str]], code: int) -> None:
    assert client.post("/ai/jobs", data=data, files=files or None).status_code == code


def test_unknown_and_malformed_job_ids(client: TestClient) -> None:
    assert client.get("/ai/jobs/" + "0" * 32).status_code == 404
    assert client.get("/ai/jobs/..%2F..%2Fetc").status_code == 404
    assert client.delete("/ai/jobs/abc").status_code == 404


def test_mock_hidden_when_disabled(client: TestClient, service: AIService) -> None:
    service.allow_mock = False
    assert all(p["task"] != "mock" for p in client.get("/ai/pipelines").json())
    res = client.post("/ai/jobs", data={"task": "mock"}, files={"image": ("a.png", _png(), "image/png")})
    assert res.status_code == 422


def test_object_swap_takes_a_reference_image(client: TestClient) -> None:
    mask = np.zeros((24, 32), np.float32)
    mask[6:18, 10:22] = 1.0
    files = {"image": ("in.png", _png(), "image/png"), "mask": ("m.png", imageio.encode_mask_png(mask), "image/png")}
    missing = client.post("/ai/jobs", data={"task": "object-swap", "tier": "fast"}, files=files)
    assert missing.status_code == 422 and "reference" in missing.json()["detail"]
    ref = np.zeros((20, 12, 4), np.uint8)
    ref[4:16, 2:10] = (20, 40, 200, 255)
    res = client.post(
        "/ai/jobs",
        data={"task": "object-swap", "tier": "fast"},
        files={**files, "reference": ("ref.png", imageio.encode_png(ref), "image/png")},
    )
    assert res.status_code == 202
    assert _wait(client, res.json()["id"])["status"] == "succeeded"

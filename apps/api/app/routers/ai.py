"""Self-hosted AI: model list, pipeline/tier availability, and jobs (create, status, result, cancel, live progress).

No external AI APIs: every job runs in our own Python service (docs/SELF_HOSTED_AI.md).
"""

from __future__ import annotations

import asyncio
import json
from typing import Annotated, Any

from dsai import pipelines
from dsai.core.registry import is_downloaded
from dsai.jobs import JobError, JobNotFound, JobStatus, create_job
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, WebSocket, WebSocketDisconnect, status
from fastapi.responses import FileResponse

from app.schemas.ai import AIModelOut, JobOut, PipelineOut
from app.services.ai_jobs import AIService, get_ai_service, job_out

router = APIRouter(prefix="/ai", tags=["ai"])

MAX_UPLOAD_BYTES = 40 * 1024 * 1024
WS_POLL_SECONDS = 0.2

Service = Annotated[AIService, Depends(get_ai_service)]


async def _read_limited(upload: UploadFile, what: str) -> bytes:
    data = await upload.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"{what} is larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB")
    return data


@router.get("/models", response_model=list[AIModelOut], response_model_by_alias=True)
async def list_models(service: Service) -> list[dict[str, Any]]:
    registry = service.cache.registry
    return [
        {
            "id": m.id,
            "name": m.name,
            "tasks": list(m.tasks),
            "features": list(m.features),
            "tier": m.tier,
            "runtime": m.runtime,
            "targets": list(m.targets),
            "license": m.license,
            "license_status": m.license_status,
            "license_url": m.license_url,
            "homepage": m.homepage,
            "size": m.size,
            "notes": m.notes,
            "files": [{"path": f.path, "size": f.size, "targets": list(f.targets)} for f in m.files],
            "downloaded_on_server": "server" in m.targets and is_downloaded(m, "server", service.cache.root),
        }
        for m in registry.models
    ]


@router.get("/pipelines", response_model=list[PipelineOut], response_model_by_alias=True)
async def list_pipelines(service: Service) -> list[dict[str, Any]]:
    return [
        {
            "task": spec.task,
            "title": spec.title,
            "needs_mask": spec.needs_mask,
            "mock": spec.mock,
            "tiers": [
                {"tier": t.value, "available": spec.tier_available(t, service.cache), "models": list(spec.models.get(t, ()))}
                for t in spec.tiers
            ],
        }
        for spec in pipelines.all_pipelines()
        if service.allow_mock or not spec.mock
    ]


@router.post("/jobs", response_model=JobOut, response_model_by_alias=True, status_code=status.HTTP_202_ACCEPTED)
async def create_ai_job(
    service: Service,
    task: Annotated[str, Form()],
    image: Annotated[UploadFile, File()],
    tier: Annotated[str, Form()] = "fast",
    params: Annotated[str, Form()] = "{}",
    mask: Annotated[UploadFile | None, File()] = None,
    reference: Annotated[UploadFile | None, File()] = None,
) -> dict[str, object]:
    try:
        parsed = json.loads(params)
    except json.JSONDecodeError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "params must be a JSON object") from None
    if not isinstance(parsed, dict):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "params must be a JSON object")
    image_bytes = await _read_limited(image, "image")
    mask_bytes = await _read_limited(mask, "mask") if mask is not None else None
    reference_bytes = await _read_limited(reference, "reference") if reference is not None else None
    try:
        # Decoding and writing the job folder is CPU/disk work: keep it off the event loop.
        state = await asyncio.to_thread(
            create_job, service.store, task, tier, image_bytes, mask_bytes, parsed, service.cache, service.allow_mock, reference_bytes
        )
    except JobError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    service.runner.submit(state.id)
    return job_out(state)


def _get_state(service: AIService, job_id: str) -> Any:
    try:
        return service.store.read(job_id)
    except JobNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Job not found") from None


@router.get("/jobs/{job_id}", response_model=JobOut, response_model_by_alias=True)
async def get_job(job_id: str, service: Service) -> dict[str, object]:
    return job_out(_get_state(service, job_id))


@router.get("/jobs/{job_id}/result", response_class=FileResponse)
async def get_job_result(job_id: str, service: Service) -> FileResponse:
    state = _get_state(service, job_id)
    if state.status != JobStatus.SUCCEEDED:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Job is {state.status.value}")
    return FileResponse(service.store.result_path(job_id), media_type="image/png", filename=f"{state.task}-{job_id[:8]}.png")


@router.delete("/jobs/{job_id}", response_model=JobOut, response_model_by_alias=True)
async def cancel_job(job_id: str, service: Service) -> dict[str, object]:
    _get_state(service, job_id)
    return job_out(service.store.request_cancel(job_id))


@router.websocket("/jobs/{job_id}/ws")
async def job_progress(websocket: WebSocket, job_id: str, service: Service) -> None:
    """Pushes the job state every time it changes; closes when the job is finished."""
    await websocket.accept()
    last: float | None = None
    try:
        while True:
            try:
                state = service.store.read(job_id)
            except JobNotFound:
                await websocket.close(code=4404, reason="Job not found")
                return
            if state.updated_at != last:
                last = state.updated_at
                await websocket.send_json(JobOut.model_validate(job_out(state)).model_dump(by_alias=True))
            if state.status.finished:
                await websocket.close()
                return
            await asyncio.sleep(WS_POLL_SECONDS)
    except WebSocketDisconnect:
        return

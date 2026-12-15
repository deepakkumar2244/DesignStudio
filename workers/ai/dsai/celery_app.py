"""Celery app for the AI worker.

Start a worker (Redis from infra/docker-compose.yml must be running):
    cd workers/ai
    uv run celery -A dsai.celery_app worker --loglevel=info --pool=solo      # --pool=solo on Windows
"""

from __future__ import annotations

import os

from celery import Celery

from dsai.jobs import JobState, JobStore, execute_job

broker = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
app = Celery("dsai", broker=broker)
app.conf.update(
    task_acks_late=True,
    worker_prefetch_multiplier=1,  # one heavy job at a time per worker process
    task_ignore_result=True,  # job state lives in the job folder, not in Celery
    task_serializer="json",
    accept_content=["json"],
)


@app.task(name="dsai.run_job")
def run_job(job_id: str) -> dict[str, object]:
    state: JobState = execute_job(job_id, JobStore())
    return {"id": state.id, "status": state.status.value}

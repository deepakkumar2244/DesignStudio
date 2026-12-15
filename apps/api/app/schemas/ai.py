from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ModelFileOut(CamelModel):
    path: str
    size: int
    targets: list[Literal["web", "server"]]


class AIModelOut(CamelModel):
    id: str
    name: str
    tasks: list[str]
    features: list[str]
    tier: int
    runtime: str
    targets: list[Literal["web", "server"]]
    license: str
    license_status: Literal["verified", "check"]
    license_url: str
    homepage: str
    size: int
    notes: str
    files: list[ModelFileOut]
    downloaded_on_server: bool


class TierOut(CamelModel):
    tier: Literal["fast", "best", "generate"]
    available: bool
    models: list[str]


class PipelineOut(CamelModel):
    task: str
    title: str
    needs_mask: bool
    mock: bool
    tiers: list[TierOut]


class JobOut(CamelModel):
    id: str
    task: str
    tier: str
    status: Literal["queued", "running", "succeeded", "failed", "cancelled"]
    progress: float = Field(ge=0, le=1)
    message: str
    error: str | None
    created_at: float
    updated_at: float
    result_url: str | None
    # Extra facts from the pipeline, e.g. offset/scale of a result of another size (JSON values).
    meta: dict[str, Any] = Field(default_factory=dict)

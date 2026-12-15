from functools import lru_cache

from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings, read from environment variables / .env."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "DesignStudio API"
    environment: str = "development"

    database_url: str = "postgresql+asyncpg://designstudio:designstudio@localhost:5432/designstudio"
    redis_url: str = "redis://localhost:6379/0"

    s3_endpoint_url: str = "http://localhost:9000"
    s3_access_key: str = "minioadmin"
    s3_secret_key: str = "minioadmin"
    s3_bucket: str = "designstudio"

    cors_origins: list[str] = ["http://localhost:3000"]
    # Also allow any localhost port in development (the web app may run on 3001, 3100, ...).
    # Set to an empty string in production.
    cors_origin_regex: str = r"http://(localhost|127\.0\.0\.1)(:\d+)?"

    # Self-hosted AI jobs. "inline" runs jobs in this process (no Redis needed); "celery" sends them to
    # `celery -A dsai.celery_app worker`. Paths: DS_MODELS_DIR, DS_AI_JOBS_DIR (see workers/ai/dsai/paths.py).
    ai_job_backend: Literal["inline", "celery"] = "inline"
    ai_inline_workers: int = 1
    # The "mock" placeholder pipeline is for development only.
    ai_allow_mock: bool = True


@lru_cache
def get_settings() -> Settings:
    return Settings()

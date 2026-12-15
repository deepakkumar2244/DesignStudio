"""Feature pipelines. One module per feature, each exposing a pure `run(image, mask, params, ctx)`.

A pipeline is registered with the tiers it supports and the models each tier needs, so the API can tell
the UI which tiers are usable right now (a tier whose model is not downloaded is greyed out).
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from dsai.core.model_cache import ModelCache
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier

RunFn = Callable[[Image, Mask | None, Mapping[str, Any], Tier, RunContext], PipelineResult]


@dataclass(frozen=True)
class PipelineSpec:
    task: str
    title: str
    run: RunFn
    tiers: tuple[Tier, ...]
    needs_mask: bool = False
    # Needs a second image (ctx.reference), e.g. the replacement for Object Swap.
    needs_reference: bool = False
    # Models each tier needs (ids from ai/models.registry.json). Tier 0 never needs one.
    models: Mapping[Tier, tuple[str, ...]] = field(default_factory=dict)
    # Placeholder pipelines (no real result yet) are only listed in development.
    mock: bool = False

    def tier_available(self, tier: Tier, cache: ModelCache) -> bool:
        if tier not in self.tiers:
            return False
        return all(cache.available(m) for m in self.models.get(tier, ()))


_REGISTRY: dict[str, PipelineSpec] = {}


def register(spec: PipelineSpec) -> PipelineSpec:
    if spec.task in _REGISTRY:
        raise ValueError(f"pipeline {spec.task!r} registered twice")
    _REGISTRY[spec.task] = spec
    return spec


def get(task: str) -> PipelineSpec:
    try:
        return _REGISTRY[task]
    except KeyError:
        raise KeyError(f"Unknown AI task: {task!r}") from None


def all_pipelines() -> list[PipelineSpec]:
    return sorted(_REGISTRY.values(), key=lambda s: s.task)


# Import modules so they register themselves.
from dsai.pipelines import bg_remove as _bg_remove  # noqa: E402,F401
from dsai.pipelines import bg_studio as _bg_studio  # noqa: E402,F401
from dsai.pipelines import enhance as _enhance  # noqa: E402,F401
from dsai.pipelines import erase as _erase  # noqa: E402,F401
from dsai.pipelines import expand as _expand  # noqa: E402,F401
from dsai.pipelines import faces as _faces  # noqa: E402,F401
from dsai.pipelines import face_swap as _face_swap  # noqa: E402,F401
from dsai.pipelines import portrait as _portrait  # noqa: E402,F401
from dsai.pipelines import mock as _mock  # noqa: E402,F401
from dsai.pipelines import select as _select  # noqa: E402,F401
from dsai.pipelines import swap as _swap  # noqa: E402,F401

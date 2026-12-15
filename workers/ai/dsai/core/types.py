"""Shared types for pipelines.

Conventions used everywhere:
- image: numpy uint8, H x W x 3 (RGB) or H x W x 4 (RGBA)
- mask:  numpy float32, H x W, values in [0, 1] (1 = selected / foreground)
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

import numpy as np
import numpy.typing as npt

Image = npt.NDArray[np.uint8]
Mask = npt.NDArray[np.float32]


class Tier(str, Enum):
    """Quality tier the user picks in the UI (docs/SELF_HOSTED_AI.md, section 0.2)."""

    FAST = "fast"  # Tier 0: classical, no model
    BEST = "best"  # Tier 1: small open model on CPU / browser
    GENERATE = "generate"  # Tier 2: self-hosted generative model


class JobCancelled(Exception):
    """Raised inside a pipeline when the user cancelled the job."""


class ModelNotDownloaded(RuntimeError):
    """The pipeline needs a model file that has not been downloaded yet."""

    def __init__(self, model_id: str) -> None:
        super().__init__(f"Model {model_id!r} is not downloaded. Run: python scripts/download_models.py {model_id}")
        self.model_id = model_id


ProgressFn = Callable[[float, str], None]
CancelFn = Callable[[], bool]


@dataclass
class RunContext:
    """Passed to every pipeline: report progress and stop early when cancelled."""

    progress: ProgressFn = lambda _fraction, _message: None
    is_cancelled: CancelFn = lambda: False
    # Optional second image (e.g. the replacement for Object Swap), RGB(A) uint8.
    reference: Image | None = None

    def step(self, fraction: float, message: str = "") -> None:
        """Report progress (0..1) and raise JobCancelled if the user cancelled."""
        if self.is_cancelled():
            raise JobCancelled()
        self.progress(min(max(fraction, 0.0), 1.0), message)


@dataclass
class PipelineResult:
    image: Image
    mask: Mask | None = None
    meta: dict[str, Any] = field(default_factory=dict)

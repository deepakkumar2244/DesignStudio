"""Placeholder pipeline: tinted copy with a "MOCK" label inside the mask.

Only for testing the job flow end to end while real feature pipelines are built (docs/SELF_HOSTED_AI.md 0.5).
"""

from __future__ import annotations

import time
from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np

from dsai.core.blend import alpha_blend
from dsai.core.mask import feather
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register


def run(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    steps = int(params.get("steps", 4))
    delay = float(params.get("delay", 0.0))
    for i in range(steps):
        ctx.step(i / steps, f"Working ({i + 1}/{steps})")
        if delay:
            time.sleep(delay)
    h, w = image.shape[:2]
    tint = image.copy()
    tint[..., :3] = np.clip(image[..., :3].astype(np.float32) * 0.6 + np.array([96, 40, 140], np.float32) * 0.4, 0, 255).astype(np.uint8)
    scale = max(0.5, min(h, w) / 300.0)
    rgb = np.ascontiguousarray(tint[..., :3])
    cv2.putText(rgb, "MOCK", (int(w * 0.05), int(h * 0.15) + int(20 * scale)), cv2.FONT_HERSHEY_SIMPLEX, scale, (255, 255, 255), max(1, int(2 * scale)), cv2.LINE_AA)
    tint[..., :3] = rgb
    region = np.ones((h, w), np.float32) if mask is None else feather(mask, 3)
    out = image.copy()
    out[..., :3] = alpha_blend(image, tint, region)
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, meta={"tier": tier.value, "mock": True})


SPEC = register(PipelineSpec(task="mock", title="Mock (testing only)", run=run, tiers=(Tier.FAST, Tier.BEST, Tier.GENERATE), mock=True))

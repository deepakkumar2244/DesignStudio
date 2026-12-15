"""Select tools (docs/SELF_HOSTED_AI.md 2.11). Each returns the selection as a grayscale image (white = selected).

- select-subject: fast = U²-Netp (4.6 MB), best = BiRefNet-lite.
- select-click: SAM 2.1 tiny; params.points = [[x, y, label], ...] in image pixels (label 1 = add, 0 = remove),
  optional params.box = [x0, y0, x1, y1]. The image embedding is cached, so repeated clicks are fast.
- refine-edge: guided-filter refinement of a rough mask the user sends.
Color select (magic wand) runs in the browser: it is instant and needs no server.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np

from dsai.core import nets
from dsai.core.matting import refine_alpha
from dsai.core.mask import guided_filter
from dsai.core.model_cache import default_cache
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines._params import num

MAX_POINTS = 32


def mask_image(mask: Mask) -> Image:
    u8 = np.clip(mask * 255.0 + 0.5, 0, 255).astype(np.uint8)
    return cv2.cvtColor(u8, cv2.COLOR_GRAY2RGB)


def run_subject(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    ctx.step(0.1, "Finding the subject")
    cache = default_cache()
    prob = nets.u2netp_mask(image, cache) if tier == Tier.FAST else nets.birefnet_mask(image, cache)
    ctx.step(0.7, "Refining edges")
    alpha = refine_alpha(image, prob)
    ctx.step(1.0, "Done")
    return PipelineResult(image=mask_image(alpha), mask=alpha, meta={"tier": tier.value})


def _points(params: Mapping[str, Any], w: int, h: int) -> list[tuple[float, float, int]]:
    raw = params.get("points", [])
    if not isinstance(raw, list) or len(raw) > MAX_POINTS:
        raise ValueError(f"points must be a list of up to {MAX_POINTS} [x, y, label] items")
    out: list[tuple[float, float, int]] = []
    for p in raw:
        if not (isinstance(p, list) and len(p) == 3 and all(isinstance(v, int | float) and not isinstance(v, bool) for v in p)):
            raise ValueError("each point must be [x, y, label]")
        x, y, label = float(p[0]), float(p[1]), int(p[2])
        if label not in (0, 1):
            raise ValueError("point label must be 1 (add) or 0 (remove)")
        out.append((min(max(x, 0.0), w - 1.0), min(max(y, 0.0), h - 1.0), label))
    return out


def _box(params: Mapping[str, Any], w: int, h: int) -> tuple[float, float, float, float] | None:
    raw = params.get("box")
    if raw is None:
        return None
    if not (isinstance(raw, list) and len(raw) == 4 and all(isinstance(v, int | float) and not isinstance(v, bool) for v in raw)):
        raise ValueError("box must be [x0, y0, x1, y1]")
    x0, y0, x1, y1 = (float(v) for v in raw)
    x0, x1 = sorted((min(max(x0, 0.0), w - 1.0), min(max(x1, 0.0), w - 1.0)))
    y0, y1 = sorted((min(max(y0, 0.0), h - 1.0), min(max(y1, 0.0), h - 1.0)))
    return x0, y0, x1, y1


def run_click(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    h, w = image.shape[:2]
    points, box = _points(params, w, h), _box(params, w, h)
    if not any(p[2] == 1 for p in points) and box is None:
        raise ValueError("Click on the object you want to select")
    ctx.step(0.1, "Reading the image")
    prob, score = nets.sam_mask(image, points, default_cache(), box)
    ctx.step(0.8, "Refining edges")
    alpha = refine_alpha(image, prob)
    ctx.step(1.0, "Done")
    return PipelineResult(image=mask_image(alpha), mask=alpha, meta={"tier": tier.value, "score": round(score, 3)})


def run_refine(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    if mask is None:
        raise ValueError("Select an area first")
    radius = int(num(params, "radius", 0, 0, 64))
    ctx.step(0.2, "Refining edges")
    if radius:
        alpha = guided_filter(image, mask, radius=radius, eps=1e-4)
        alpha = np.where(mask >= 0.999, np.maximum(alpha, mask), alpha).astype(np.float32)
    else:
        alpha = refine_alpha(image, mask)
    ctx.step(1.0, "Done")
    return PipelineResult(image=mask_image(alpha), mask=alpha, meta={"tier": tier.value})


register(PipelineSpec(task="select-subject", title="Select Subject", run=run_subject, tiers=(Tier.FAST, Tier.BEST), models={Tier.FAST: ("u2netp",), Tier.BEST: ("birefnet-lite-fp32",)}))
register(PipelineSpec(task="select-click", title="Click Select", run=run_click, tiers=(Tier.BEST,), models={Tier.BEST: ("sam2.1-tiny",)}))
register(PipelineSpec(task="refine-edge", title="Refine Edge", run=run_refine, tiers=(Tier.FAST,), needs_mask=True))

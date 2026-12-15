"""Background Remover (docs/SELF_HOSTED_AI.md 2.1).

fast: GrabCut from a centred rectangle, or from the box around the area the user painted.
best: BiRefNet-lite (MIT) on CPU.
Both: alpha refined to the image's edges, foreground colours cleaned (no old-background fringe), then
output as a transparent cutout or over a new background (colour or blurred original).
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np

from dsai.core import nets
from dsai.core.matting import estimate_foreground, grabcut_mask, parse_hex_color, refine_alpha
from dsai.core.mask import dilate, feather
from dsai.core.model_cache import default_cache
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines._params import flag, num, text


def subject_alpha(image: Image, hint: Mask | None, tier: Tier, ctx: RunContext) -> Mask:
    """Soft subject mask in [0, 1], refined to the image's edges."""
    ctx.step(0.05, "Finding the subject")
    if tier == Tier.FAST:
        prob = grabcut_mask(image, hint=hint)
    else:
        prob = nets.birefnet_mask(image, default_cache())
        if hint is not None and np.any(hint >= 0.5):
            # Keep entire connected subjects touched by a brush stroke, including soft edges.
            _, labels = cv2.connectedComponents((prob >= 0.5).astype(np.uint8), connectivity=8)
            picked = np.unique(labels[hint >= 0.5])
            picked = picked[picked != 0]
            if picked.size:
                hard = np.isin(labels, picked).astype(np.float32)
                halo = dilate(hard, max(3, round(min(prob.shape) / 100))) > 0
                prob = np.where((hard > 0) | (halo & (labels == 0)), prob, 0).astype(np.float32)
            else:
                # The automatic model found a different subject. Retry from the user's seeds.
                prob = grabcut_mask(image, hint=hint)
    ctx.step(0.6, "Refining edges")
    return refine_alpha(image, prob)


def compose(image: Image, alpha: Mask, background: str, decontaminate: bool) -> Image:
    """Cutout over the chosen background: "transparent", "blur" or a #rrggbb colour."""
    fg = estimate_foreground(image, alpha) if decontaminate else image[..., :3].copy()
    a = alpha[..., None]
    if background == "transparent":
        return np.dstack([fg, np.clip(alpha * 255.0 + 0.5, 0, 255).astype(np.uint8)])
    if background == "blur":
        sigma = max(4.0, max(image.shape[:2]) * 0.015)
        # Blur the background without the subject bleeding into it.
        bg_only = image[..., :3].astype(np.float32) * (1.0 - a)
        weight = cv2.GaussianBlur((1.0 - alpha).astype(np.float32), (0, 0), sigma)[..., None]
        bg = cv2.GaussianBlur(bg_only, (0, 0), sigma) / np.maximum(weight, 1e-3)
    else:
        r, g, b = parse_hex_color(background)
        bg = np.empty(image.shape[:2] + (3,), np.float32)
        bg[:] = (r, g, b)
    out = fg.astype(np.float32) * a + bg * (1.0 - a)
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


def run(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    background = text(params, "background", "transparent", 16)
    if background not in ("transparent", "blur"):
        parse_hex_color(background)  # validates
    softness = num(params, "edgeSoftness", 0.0, 0.0, 20.0)
    decontaminate = flag(params, "cleanEdges", True)

    alpha = subject_alpha(image, mask, tier, ctx)
    if softness > 0:
        alpha = feather(alpha, softness)
    if image.ndim == 3 and image.shape[2] == 4:  # keep existing transparency
        alpha = alpha * (image[..., 3].astype(np.float32) / 255.0)
    ctx.step(0.8, "Cleaning edge colours")
    out = compose(image, alpha, background, decontaminate)
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, mask=alpha, meta={"tier": tier.value, "coverage": round(float(alpha.mean()), 4)})


SPEC = register(
    PipelineSpec(
        task="bg-remove",
        title="Background Remover",
        run=run,
        tiers=(Tier.FAST, Tier.BEST),
        models={Tier.BEST: ("birefnet-lite-fp32",)},
    )
)

"""Portrait / background blur with depth (docs/SELF_HOSTED_AI.md 2.10).

Depth Anything V2 Small (Apache-2.0; Base/Large are non-commercial and banned) gives relative depth;
the subject (U²-Netp) stays sharp; everything else gets a lens blur whose radius grows with the depth
distance from the focus, with a disc kernel (round bokeh) and boosted highlights.
fast = blur by the subject mask only (no depth model). best also offers depth fog (haze grows with distance).
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core import nets
from dsai.core.matting import refine_alpha
from dsai.core.model_cache import default_cache
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines._params import choice, num

DEPTH_SIDE = 518
LEVELS = 5
WORK_SIDE = 1400  # the blurred layers are computed at this size (blur hides the resolution)


def depth_map(rgb: Image) -> npt.NDArray[np.float32]:
    """Relative depth in [0, 1], 1 = nearest."""
    session: Any = default_cache().get("depth-anything-v2-small")
    h, w = rgb.shape[:2]
    s = DEPTH_SIDE / max(h, w)
    dw, dh = max(14, round(w * s / 14) * 14), max(14, round(h * s / 14) * 14)
    x = cv2.resize(rgb, (dw, dh), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
    x = (x - np.array([0.485, 0.456, 0.406], np.float32)) / np.array([0.229, 0.224, 0.225], np.float32)
    d = session.run(None, {"pixel_values": np.ascontiguousarray(x.transpose(2, 0, 1)[None])})[0][0]
    d = cv2.resize(d.astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    lo, hi = np.percentile(d, 1), np.percentile(d, 99)
    return np.clip((d - lo) / max(hi - lo, 1e-6), 0, 1).astype(np.float32)


def _disc(r: int) -> npt.NDArray[np.float32]:
    k = np.zeros((2 * r + 1, 2 * r + 1), np.float32)
    cv2.circle(k, (r, r), r, 1.0, -1, cv2.LINE_AA)
    return k / k.sum()


def lens_blur(rgb: Image, amount: npt.NDArray[np.float32], radius: float, highlights: float) -> Image:
    """Blur each pixel by amount (0..1) x radius px with a disc kernel; bright spots become bokeh discs."""
    h, w = rgb.shape[:2]
    s = min(1.0, WORK_SIDE / max(h, w))
    small = cv2.resize(rgb, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA) if s < 1 else rgb
    lin = np.power(small.astype(np.float32) / 255.0, 2.2)
    lum = lin.mean(axis=2, keepdims=True)
    lin = lin * (1 + highlights * 6 * np.clip((lum - 0.6) / 0.4, 0, 1) ** 2)
    layers = [lin]
    for i in range(1, LEVELS):
        r = max(1, round(radius * s * i / (LEVELS - 1)))
        layers.append(cv2.filter2D(lin, -1, _disc(r), borderType=cv2.BORDER_REFLECT))
    t = cv2.resize(amount, (small.shape[1], small.shape[0]), interpolation=cv2.INTER_LINEAR) * (LEVELS - 1)
    idx = np.clip(np.floor(t).astype(np.int32), 0, LEVELS - 2)
    frac = (t - idx)[..., None]
    stack = np.stack(layers)
    rows, cols = np.indices(idx.shape)
    out = stack[idx, rows, cols] * (1 - frac) + stack[idx + 1, rows, cols] * frac
    out = np.power(np.clip(out / (1 + highlights * 0.5), 0, 1), 1 / 2.2) * 255.0
    out = np.clip(out + 0.5, 0, 255).astype(np.uint8)
    return cv2.resize(out, (w, h), interpolation=cv2.INTER_CUBIC) if s < 1 else out


def run(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    blur = num(params, "blur", 0.5, 0.0, 1.0)
    highlights = num(params, "highlights", 0.4, 0.0, 1.0)
    focus = choice(params, "focus", "subject", ("subject", "near", "far"))
    fog = num(params, "fog", 0.0, 0.0, 1.0)
    rgb = np.ascontiguousarray(image[..., :3])
    h, w = rgb.shape[:2]
    d: npt.NDArray[np.float32] | None = None
    radius = max(2.0, blur * max(h, w) * 0.025)
    ctx.step(0.1, "Finding the subject")
    cache = default_cache()
    subject = mask if mask is not None and float(mask.max()) >= 0.5 else refine_alpha(rgb, nets.u2netp_mask(rgb, cache))
    if tier == Tier.BEST:
        ctx.step(0.35, "Estimating depth")
        d = depth_map(rgb)
        f = float(np.median(d[subject >= 0.5])) if focus == "subject" and (subject >= 0.5).any() else (1.0 if focus == "near" else 0.0)
        amount = np.clip(np.abs(d - f) * 2.2, 0, 1)
    else:
        amount = np.clip(1.0 - cv2.GaussianBlur(subject, (0, 0), max(3.0, radius)), 0, 1)
    keep = subject if focus == "subject" else np.zeros_like(subject)
    amount = amount * (1 - keep)
    ctx.step(0.6, "Lens blur")
    blurred = lens_blur(rgb, amount.astype(np.float32), radius, highlights)
    a = keep[..., None]
    mixed = rgb.astype(np.float32) * a + blurred.astype(np.float32) * (1 - a)
    if fog > 0 and d is not None:  # haze that thickens with distance, tinted by the brightest far area
        far = d < np.percentile(d, 20)
        tint = np.percentile(mixed[far], 90, axis=0) if far.any() else np.array([225.0, 228.0, 232.0])
        haze = (fog * 0.85 * (1 - d) ** 1.5)[..., None]
        mixed = mixed * (1 - haze) + tint * haze
    out = np.clip(mixed + 0.5, 0, 255).astype(np.uint8)
    if image.ndim == 3 and image.shape[2] == 4:
        out = np.dstack([out, image[..., 3]])
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, meta={"tier": tier.value})


register(
    PipelineSpec(
        task="portrait-blur",
        title="Portrait Blur",
        run=run,
        tiers=(Tier.FAST, Tier.BEST),
        models={Tier.FAST: ("u2netp",), Tier.BEST: ("u2netp", "depth-anything-v2-small")},
    )
)

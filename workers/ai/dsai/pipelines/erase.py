"""Object Eraser (docs/SELF_HOSTED_AI.md 2.2): remove what the user painted and fill it naturally.

fast: small spots and scratches with cv2.inpaint (Telea); larger areas with OpenCV's frequency-selective
      reconstruction (cv2.xphoto, texture-aware) on a padded crop.
best: LaMa (Apache-2.0) on a padded crop resized to 512.
Both: the grain of the surroundings is added back, and the fill is pasted with a feathered edge; pixels
away from the mask stay byte-identical.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np

from dsai.core import nets
from dsai.core.blend import alpha_blend
from dsai.core.mask import dilate, feather, padded_box
from dsai.core.model_cache import default_cache
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines._params import num

FSR_MAX_SIDE = 384  # frequency-selective reconstruction is slow; run it on a reduced crop


def _classical_fill(crop: Image, m: Mask) -> Image:
    hard = (m >= 0.5).astype(np.uint8)
    area = int(hard.sum())
    if area <= 1500 or area <= 0.004 * hard.size:
        return cv2.inpaint(np.ascontiguousarray(crop), hard * 255, 5, cv2.INPAINT_TELEA)
    h, w = crop.shape[:2]
    s = min(1.0, FSR_MAX_SIDE / max(h, w))
    sw, sh = max(8, round(w * s)), max(8, round(h * s))
    small = cv2.resize(crop, (sw, sh), interpolation=cv2.INTER_AREA)
    sm = (cv2.resize(hard.astype(np.float32), (sw, sh), interpolation=cv2.INTER_AREA) > 0).astype(np.uint8)
    sm = cv2.dilate(sm, np.ones((3, 3), np.uint8))
    if sm.all():
        return cv2.inpaint(np.ascontiguousarray(crop), hard * 255, 5, cv2.INPAINT_TELEA)
    out = np.zeros_like(small)
    # xphoto's mask is inverted: 0 = missing pixels.
    cv2.xphoto.inpaint(np.ascontiguousarray(small), (1 - sm) * 255, out, cv2.xphoto.INPAINT_FSR_FAST)
    return cv2.resize(out, (w, h), interpolation=cv2.INTER_CUBIC)


def match_grain(filled: Image, original: Image, m: Mask, seed: int = 0) -> Image:
    """Add noise like the surroundings' grain so the fill is not suspiciously smooth."""
    gray = cv2.cvtColor(original, cv2.COLOR_RGB2GRAY).astype(np.float32)
    detail = gray - cv2.GaussianBlur(gray, (0, 0), 1.5)
    ring = (dilate(m, 12) >= 0.5) & (m < 0.5)
    if int(ring.sum()) < 50:
        return filled
    sigma = float(np.std(detail[ring]))
    if sigma < 0.8:
        return filled
    noise = np.random.default_rng(seed).normal(0.0, sigma * 0.8, filled.shape[:2]).astype(np.float32)
    noise = cv2.GaussianBlur(noise, (0, 0), 0.6)
    return np.clip(filled.astype(np.float32) + noise[..., None], 0, 255).astype(np.uint8)


def run(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    if mask is None or float(mask.max()) < 0.5:
        raise ValueError("Paint over what you want to remove")
    spread = num(params, "spread", 6.0, 0.0, 40.0)
    rgb = np.ascontiguousarray(image[..., :3])
    h, w = rgb.shape[:2]
    # Grow the mask a little: objects' soft edges and shadows are usually just outside the stroke.
    selected = (mask >= 0.5).astype(np.float32)
    if not np.any(selected == 0):
        raise ValueError("Leave some unselected background so the eraser has pixels to fill from")
    m = dilate(selected, max(1, round(spread * max(h, w) / 1000))) if spread > 0 else selected
    if not np.any(m == 0):
        m = selected
    box = padded_box(m, pad=0.6, min_pad=48, square=True)
    assert box is not None
    x, y, bw, bh = box
    crop, mcrop = rgb[y : y + bh, x : x + bw], m[y : y + bh, x : x + bw]
    ctx.step(0.1, "Filling the area")
    filled_crop = nets.lama_inpaint(crop, mcrop, default_cache()) if tier == Tier.BEST else _classical_fill(crop, mcrop)
    ctx.step(0.8, "Blending")
    filled_crop = match_grain(filled_crop, crop, mcrop)
    # Only the padding may fade. Mixing original pixels into the selected object leaves a ghost.
    core = selected[y : y + bh, x : x + bw]
    soft = np.maximum(core, feather(mcrop, max(2.0, max(h, w) / 600))) * mcrop
    out = image.copy()
    out[y : y + bh, x : x + bw, :3] = alpha_blend(crop, filled_crop, soft)
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, meta={"tier": tier.value, "box": [x, y, bw, bh]})


SPEC = register(
    PipelineSpec(
        task="object-erase",
        title="Object Eraser",
        run=run,
        tiers=(Tier.FAST, Tier.BEST),
        needs_mask=True,
        models={Tier.BEST: ("lama",)},
    )
)

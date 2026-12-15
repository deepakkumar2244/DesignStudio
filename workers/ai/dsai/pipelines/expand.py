"""Magic Expand / outpainting (docs/SELF_HOSTED_AI.md 2.3). The original pixels are never changed.

fast: mirror the borders into the new area, blur more with distance from the seam (hides the mirror),
      add the original's grain. Good for sky, walls, sand, studio backdrops.
Only the grain is matched afterwards (a global colour transfer would break gradients).
best: LaMa outpainting in rings: each ring fills up to `step` px of new area next to known pixels,
      with 512 px windows that overlap the known image (so each window has real context).
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np

from dsai.core import nets
from dsai.core.model_cache import default_cache
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines._params import choice, num
from dsai.pipelines.erase import match_grain

RATIOS: dict[str, float | None] = {"keep": None, "1:1": 1.0, "4:5": 0.8, "3:4": 0.75, "2:3": 2 / 3, "9:16": 9 / 16, "3:2": 1.5, "4:3": 4 / 3, "16:9": 16 / 9}
ANCHORS = ("center", "top", "bottom", "left", "right")
MAX_OUT_PIXELS = 36_000_000
WORK_SIDE = 1024  # LaMa works on a version of the canvas with this long side
CLASSICAL_WORK_SIDE = 1536  # Bound full-frame blur intermediates on CPU-only machines
MAX_GRAIN_PIXELS = 4_000_000
STEP = 160  # new pixels filled per ring (at work scale)


def target_size(w: int, h: int, ratio: str, grow: float) -> tuple[int, int]:
    r = RATIOS[ratio]
    if r is None:
        ow, oh = w, h
    elif w / h < r:
        ow, oh = round(h * r), h
    else:
        ow, oh = w, round(w / r)
    ow, oh = round(ow * (1 + grow)), round(oh * (1 + grow))
    return max(ow, w), max(oh, h)


def offsets(w: int, h: int, ow: int, oh: int, anchor: str) -> tuple[int, int]:
    left = {"left": 0, "right": ow - w}.get(anchor, (ow - w) // 2)
    top = {"top": 0, "bottom": oh - h}.get(anchor, (oh - h) // 2)
    return left, top


def classical_fill(canvas: Image, unknown: Mask) -> Image:
    """Mirror padding blurred progressively with the distance to the original."""
    h, w = unknown.shape
    dist = cv2.distanceTransform((unknown > 0.5).astype(np.uint8), cv2.DIST_L2, 5)
    s = max(h, w) / 1000.0
    levels = [(0.0, canvas.astype(np.float32))]
    for d, sigma in ((24 * s, 2 * s), (80 * s, 6 * s), (200 * s, 14 * s), (420 * s, 28 * s)):
        levels.append((d, cv2.GaussianBlur(canvas, (0, 0), max(0.8, sigma)).astype(np.float32)))
    out = levels[0][1].copy()
    for (d0, a), (d1, b) in zip(levels, levels[1:], strict=False):
        t = np.clip((dist - d0) / max(d1 - d0, 1e-3), 0, 1)[..., None]
        sel = (dist > d0)[..., None]
        out = np.where(sel, a * (1 - t) + b * t, out)
    far = (dist > levels[-1][0])[..., None]
    out = np.where(far, levels[-1][1], out)
    return np.clip(out, 0, 255).astype(np.uint8)


def mirror_fill(canvas: Image, unknown: Mask) -> Image:
    """Extend the background at a bounded working size; the caller restores the original pixels."""
    h, w = unknown.shape
    if max(h, w) <= CLASSICAL_WORK_SIDE:
        return classical_fill(canvas, unknown)
    scale = CLASSICAL_WORK_SIDE / max(h, w)
    size = (max(1, round(w * scale)), max(1, round(h * scale)))
    reduced = cv2.resize(canvas, size, interpolation=cv2.INTER_AREA)
    mask = cv2.resize(unknown, size, interpolation=cv2.INTER_AREA)
    if not np.any(mask <= 0.5):
        # A very narrow source strip can disappear at preview resolution.
        return canvas.copy()
    return cv2.resize(classical_fill(reduced, mask), (w, h), interpolation=cv2.INTER_CUBIC)


def lama_outpaint(canvas: Image, unknown: Mask, ctx: RunContext, first: float, span: float) -> Image:
    """Fill `unknown` ring by ring with LaMa on overlapping windows (canvas is at work scale)."""
    cache = default_cache()
    out = canvas.copy()
    todo = unknown > 0.5
    h, w = todo.shape
    win = min(512, h, w)
    stride = max(64, win - 160)
    total = max(1, int(todo.sum()))
    if todo.all():
        return out
    while todo.any():
        ctx.step(first + span * (1 - todo.sum() / total), "Painting the new area")
        dist = cv2.distanceTransform(todo.astype(np.uint8), cv2.DIST_L2, 5)
        ring = todo & (dist <= STEP)
        ys = list(range(0, max(1, h - win) + 1, stride)) + [max(0, h - win)]
        xs = list(range(0, max(1, w - win) + 1, stride)) + [max(0, w - win)]
        for y in sorted(set(ys)):
            for x in sorted(set(xs)):
                r = ring[y : y + win, x : x + win]
                if not r.any():
                    continue
                window = out[y : y + win, x : x + win]
                hole = todo[y : y + win, x : x + win].astype(np.float32)
                if hole.mean() > 0.85:  # not enough context yet: a later ring will cover it
                    continue
                filled = nets.lama_inpaint(window, hole, cache)
                window[r] = filled[r]
                todo[y : y + win, x : x + win][r] = False
                ring[y : y + win, x : x + win][r] = False
                ctx.step(first + span * (1 - todo.sum() / total), "Painting the new area")
        if ring.any():  # windows were all too empty: fall back for this ring
            out[ring] = classical_fill(out, todo.astype(np.float32))[ring]
            todo[ring] = False
    return out


def run(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    ratio = choice(params, "ratio", "1:1", tuple(RATIOS))
    grow = num(params, "grow", 0.0, 0.0, 1.0)
    anchor = choice(params, "anchor", "center", ANCHORS)
    h, w = image.shape[:2]
    ow, oh = target_size(w, h, ratio, grow)
    if (ow, oh) == (w, h):
        raise ValueError("The image already has this shape: pick another ratio or zoom out")
    if ow * oh > MAX_OUT_PIXELS:
        raise ValueError("The expanded image would be too large")
    left, top = offsets(w, h, ow, oh, anchor)
    rgb = np.ascontiguousarray(image[..., :3])
    pads = ((top, oh - h - top), (left, ow - w - left), (0, 0))
    canvas = np.pad(rgb, pads, mode="symmetric")
    unknown = np.ones((oh, ow), np.float32)
    unknown[top : top + h, left : left + w] = 0.0

    ctx.step(0.05, "Extending the edges")
    fill = mirror_fill(canvas, unknown)
    if tier == Tier.BEST:
        s = min(1.0, WORK_SIDE / max(ow, oh))
        sw, sh = max(8, round(ow * s)), max(8, round(oh * s))
        small = cv2.resize(fill, (sw, sh), interpolation=cv2.INTER_AREA)
        small_unknown = (cv2.resize(unknown, (sw, sh), interpolation=cv2.INTER_LINEAR) > 0.01).astype(np.float32)
        painted = lama_outpaint(small, small_unknown, ctx, 0.1, 0.8)
        big = cv2.resize(painted, (ow, oh), interpolation=cv2.INTER_CUBIC)
        # Ease the LaMa colors into the reflected edge without touching source pixels.
        # Blend in horizontal bands so the full-size RGB float intermediates never coexist.
        del painted
        seam = max(2.0, max(ow, oh) * 0.007)
        xs = np.arange(ow, dtype=np.float32)
        dx = np.maximum(np.maximum(left - xs, xs - (left + w - 1)), 0.0)
        for y in range(0, oh, 128):
            ys = np.arange(y, min(y + 128, oh), dtype=np.float32)
            dy = np.maximum(np.maximum(top - ys, ys - (top + h - 1)), 0.0)
            weight = np.minimum(np.hypot(dy[:, None], dx) / seam, 1.0)[..., None]
            weight = weight * weight * (3.0 - 2.0 * weight)
            rows = slice(y, y + len(ys))
            fill[rows] = np.rint(fill[rows] * (1.0 - weight) + big[rows] * weight).astype(np.uint8)
        del big

    ctx.step(0.92, "Matching grain")
    # Mirror and LaMa both reuse the original's own colours; a global colour transfer would break
    # gradients (sky, studio sweeps), so only the grain is matched.
    # Grain matching is optional; avoid multiple extra full-size allocations for large outputs.
    out = match_grain(fill, canvas, unknown) if ow * oh <= MAX_GRAIN_PIXELS else fill
    out[top : top + h, left : left + w] = rgb  # original pixels, untouched
    if image.ndim == 3 and image.shape[2] == 4:
        alpha = np.full((oh, ow), 255, np.uint8)
        alpha[top : top + h, left : left + w] = image[..., 3]
        out = np.dstack([out, alpha])
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, meta={"tier": tier.value, "offset": [left, top], "scale": 1, "size": [ow, oh]})


SPEC = register(PipelineSpec(task="expand", title="Expand Image", run=run, tiers=(Tier.FAST, Tier.BEST), models={Tier.BEST: ("lama",)}))

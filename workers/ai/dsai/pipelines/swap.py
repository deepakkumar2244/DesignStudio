"""Object Swap, Mode A (docs/SELF_HOSTED_AI.md 2.4): replace the selected object with another image.

1. remove the old object (Object Eraser: classical fill or LaMa), 2. cut out the replacement (its own
transparency, or the Background Remover), 3. fit it to the old object's box, standing on the same base,
4. harmonize colours with the surroundings, 5. contact/cast shadow, 6. composite with matching grain.

Color swap (Tier 0): recolour the selected object in LAB, keeping its shading.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import numpy as np

from dsai.core.color import lab_to_rgb, rgb_to_lab
from dsai.core.composite import composite, crop_to_alpha, harmonize, place, shadow_map
from dsai.core.mask import bbox, dilate, feather
from dsai.core.matting import parse_hex_color
from dsai.core.shadow import apply_shadow
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines import bg_remove, erase
from dsai.pipelines._params import choice, flag, num, text


class _Sub(RunContext):
    """Progress of a sub-step mapped into [start, start + span] of the parent job."""

    def __init__(self, parent: RunContext, start: float, span: float) -> None:
        super().__init__(progress=lambda f, m: parent.step(start + span * f, m), is_cancelled=parent.is_cancelled)


def replacement_alpha(ref: Image, tier: Tier, ctx: RunContext) -> Mask:
    if ref.ndim == 3 and ref.shape[2] == 4 and int(ref[..., 3].min()) < 250:
        return (ref[..., 3].astype(np.float32) / 255.0).astype(np.float32)
    return bg_remove.subject_alpha(ref, None, tier, ctx)


def fit_box(target: tuple[int, int, int, int], w: int, h: int, fit: str, scale: float) -> tuple[int, int, int, int]:
    """Box (x, y, w, h) for a w x h replacement inside the old object's box, standing on its base."""
    tx, ty, tw, th = target
    if fit == "stretch":
        nw, nh = tw, th
    else:
        k = min(tw / w, th / h) if fit == "contain" else max(tw / w, th / h)
        nw, nh = w * k, h * k
    nw, nh = max(1, round(nw * scale)), max(1, round(nh * scale))
    return round(tx + (tw - nw) / 2), ty + th - nh, nw, nh


def run_swap(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    if mask is None or float(mask.max()) < 0.5:
        raise ValueError("Select the object to replace first")
    ref = ctx.reference
    if ref is None:
        raise ValueError("Choose the replacement image")
    fit = choice(params, "fit", "contain", ("contain", "cover", "stretch"))
    scale = num(params, "scale", 1.0, 0.3, 2.0)
    strength = num(params, "harmonize", 0.6, 0.0, 1.0)
    shadow = choice(params, "shadow", "contact", ("none", "contact", "cast"))
    target = bbox(mask)
    assert target is not None

    background = erase.run(image, mask, {"spread": 6}, tier, _Sub(ctx, 0.0, 0.5)).image[..., :3]
    ctx.step(0.5, "Cutting out the replacement")
    alpha_ref = replacement_alpha(ref, tier, _Sub(ctx, 0.5, 0.3))
    fg_crop, a_crop, _ = crop_to_alpha(ref[..., :3], alpha_ref)
    ctx.step(0.82, "Fitting and blending")
    h, w = image.shape[:2]
    box = fit_box(target, fg_crop.shape[1], fg_crop.shape[0], fit, scale)
    fg, alpha = place(fg_crop, a_crop, (h, w), box)
    ring = np.clip(dilate(mask, max(8, round(max(h, w) * 0.04))) - (mask >= 0.5), 0, 1).astype(np.float32)
    fg = harmonize(fg, alpha, background, strength, ring)
    background = apply_shadow(background, shadow_map(alpha, shadow, background))
    alpha = feather(alpha, 0.8)
    fg = erase.match_grain(fg, background, alpha)
    out = composite(background, fg, alpha)
    if image.ndim == 3 and image.shape[2] == 4:
        out = np.dstack([out, image[..., 3]])
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, meta={"tier": tier.value, "box": list(box)})


def run_color(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    if mask is None or float(mask.max()) < 0.5:
        raise ValueError("Select the object to recolour first")
    target = parse_hex_color(text(params, "color", "#e11d48", 16))
    strength = num(params, "strength", 1.0, 0.0, 1.0)
    lightness = num(params, "lightness", 0.4, 0.0, 1.0)
    keep_texture = flag(params, "keepTexture", True)
    ctx.step(0.2, "Recolouring")
    lab = rgb_to_lab(image[..., :3])
    t = rgb_to_lab(np.array([[target]], np.uint8))[0, 0]
    sel = mask >= 0.5
    mean = lab[sel].mean(axis=0)
    out = lab.copy()
    detail = 0.35 if keep_texture else 0.0
    out[..., 1] = t[1] + (lab[..., 1] - mean[1]) * detail
    out[..., 2] = t[2] + (lab[..., 2] - mean[2]) * detail
    out[..., 0] = np.clip(lab[..., 0] + (t[0] - mean[0]) * lightness, 0, 100)
    recol = lab_to_rgb(out)
    soft = (feather(mask, 1.5) * strength)[..., None]
    rgb = np.clip(image[..., :3].astype(np.float32) * (1 - soft) + recol.astype(np.float32) * soft + 0.5, 0, 255).astype(np.uint8)
    res = np.dstack([rgb, image[..., 3]]) if image.ndim == 3 and image.shape[2] == 4 else rgb
    ctx.step(1.0, "Done")
    return PipelineResult(image=res, meta={"tier": tier.value})


register(
    PipelineSpec(
        task="object-swap",
        title="Object Swap",
        run=run_swap,
        tiers=(Tier.FAST, Tier.BEST),
        needs_mask=True,
        needs_reference=True,
        models={Tier.BEST: ("lama", "birefnet-lite-fp32")},
    )
)
register(PipelineSpec(task="color-swap", title="Recolor Object", run=run_color, tiers=(Tier.FAST,), needs_mask=True))

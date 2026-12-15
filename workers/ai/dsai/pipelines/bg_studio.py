"""Background Studio (docs/SELF_HOSTED_AI.md 2.5, Tier 0) and Product Photo (2.18).

bg-studio: keep the subject, put it on one of our procedural backgrounds (or a blurred original),
harmonize it, add a shadow and an optional glossy reflection. Same image size.
product-photo: cut out the product and place it centred on a square (or 4:5 / 3:4) marketplace canvas
with padding, white or studio backdrop, and a shadow. New image size.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np

from dsai.core.backgrounds import GENERATORS
from dsai.core.composite import SHADOWS, add_reflection, composite, crop_to_alpha, harmonize, place, shadow_map
from dsai.core.matting import estimate_foreground, parse_hex_color
from dsai.core.shadow import apply_shadow
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines import bg_remove
from dsai.pipelines._params import choice, flag, num, text

STYLES = (*GENERATORS, "blur")
PRODUCT_RATIOS = {"1:1": 1.0, "4:5": 0.8, "3:4": 0.75}


def subject(image: Image, hint: Mask | None, tier: Tier, ctx: RunContext) -> tuple[Image, Mask]:
    """Subject colours (edges cleaned) and alpha; an already transparent image keeps its own alpha."""
    if image.ndim == 3 and image.shape[2] == 4 and int(image[..., 3].min()) < 250:
        alpha = (image[..., 3].astype(np.float32) / 255.0).astype(np.float32)
        ctx.step(0.5, "Using the image's transparency")
        return image[..., :3].copy(), alpha
    alpha = bg_remove.subject_alpha(image, hint, tier, ctx)
    return estimate_foreground(image, alpha), alpha


def background(style: str, h: int, w: int, c1: tuple[int, int, int], c2: tuple[int, int, int], seed: int, original: Image) -> Image:
    if style == "blur":
        sigma = max(6.0, max(h, w) * 0.02)
        return cv2.GaussianBlur(original[..., :3], (0, 0), sigma)
    return np.clip(GENERATORS[style](h, w, c1, c2, seed) + 0.5, 0, 255).astype(np.uint8)


def run_studio(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    style = choice(params, "style", "studio", STYLES)
    c1 = parse_hex_color(text(params, "color1", "#f1f5f9", 16))
    c2 = parse_hex_color(text(params, "color2", "#94a3b8", 16))
    shadow = choice(params, "shadow", "contact", SHADOWS)
    reflection = flag(params, "reflection", False)
    strength = num(params, "harmonize", 0.3, 0.0, 1.0)
    seed = int(num(params, "seed", 7, 0, 1_000_000))
    h, w = image.shape[:2]
    fg, alpha = subject(image, mask, tier, ctx)
    ctx.step(0.7, "Building the background")
    bg = background(style, h, w, c1, c2, seed, image)
    fg = harmonize(fg, alpha, bg, strength)
    bg = apply_shadow(bg, shadow_map(alpha, shadow, bg))
    if reflection:
        bg = add_reflection(bg, fg, alpha)
    out = composite(bg, fg, alpha)
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, meta={"tier": tier.value})


def run_product(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    ratio = choice(params, "ratio", "1:1", tuple(PRODUCT_RATIOS))
    size = int(num(params, "size", 2000, 500, 4000))
    padding = num(params, "padding", 0.1, 0.0, 0.4)
    backdrop = choice(params, "backdrop", "white", ("white", "studio", "transparent"))
    shadow = choice(params, "shadow", "contact", SHADOWS)
    reflection = flag(params, "reflection", False)
    fg, alpha = subject(image, mask, tier, ctx)
    ctx.step(0.7, "Placing the product")
    fg_c, a_c, (sx, sy, _, _) = crop_to_alpha(fg, alpha)
    ow, oh = size, round(size / PRODUCT_RATIOS[ratio])
    k = min(ow * (1 - 2 * padding) / fg_c.shape[1], oh * (1 - 2 * padding) / fg_c.shape[0])
    pw, ph = max(1, round(fg_c.shape[1] * k)), max(1, round(fg_c.shape[0] * k))
    px, py = (ow - pw) // 2, (oh - ph) // 2
    fg_full, a_full = place(fg_c, a_c, (oh, ow), (px, py, pw, ph))
    if backdrop == "transparent":
        out = np.dstack([fg_full, np.clip(a_full * 255 + 0.5, 0, 255).astype(np.uint8)])
    else:
        bg = np.full((oh, ow, 3), 255, np.uint8) if backdrop == "white" else background("studio", oh, ow, (248, 250, 252), (203, 213, 225), 0, fg_full)
        bg = apply_shadow(bg, shadow_map(a_full, shadow, bg, strength=0.8))
        if reflection:
            bg = add_reflection(bg, fg_full, a_full, opacity=0.22)
        out = composite(bg, fg_full, a_full)
    ctx.step(1.0, "Done")
    # Where the original image's (0, 0) lands in the result, and at which scale: the editor uses it to
    # place the new layer over the old one.
    return PipelineResult(image=out, meta={"tier": tier.value, "offset": [round(px - sx * k, 2), round(py - sy * k, 2)], "scale": round(k, 6), "size": [ow, oh]})


register(PipelineSpec(task="bg-studio", title="Background Studio", run=run_studio, tiers=(Tier.FAST, Tier.BEST), models={Tier.BEST: ("birefnet-lite-fp32",)}))
register(PipelineSpec(task="product-photo", title="Product Photo", run=run_product, tiers=(Tier.FAST, Tier.BEST), models={Tier.BEST: ("birefnet-lite-fp32",)}))

"""Placing a cut-out subject on a background: harmonize colours, synthesize shadows and a reflection,
and composite (docs/SELF_HOSTED_AI.md 2.4 steps 5–7, 2.5, 2.18)."""

from __future__ import annotations

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core.color import match_luminance, reinhard_transfer
from dsai.core.mask import bbox, dilate
from dsai.core.shadow import apply_shadow, cast_shadow, contact_shadow, estimate_light_angle
from dsai.core.types import Image, Mask

SHADOWS = ("none", "contact", "cast", "floating")


def harmonize(fg: Image, alpha: Mask, background: Image, strength: float, ring: Mask | None = None) -> Image:
    """Shift the subject's colours toward the background around it (Reinhard LAB + luminance)."""
    if strength <= 0:
        return fg[..., :3].copy()
    sel = (alpha >= 0.5).astype(np.float32)
    if ring is None:
        ring = np.clip(dilate(sel, max(8, round(max(alpha.shape) * 0.06))) - sel, 0, 1)
    if float(ring.max()) < 0.5:
        ring = None
    # Colour cast only partly: a red product must stay red.
    out = reinhard_transfer(fg[..., :3], background[..., :3], sel, ring, strength=0.35 * strength)
    lum = match_luminance(out, background[..., :3], sel, ring)
    return (out.astype(np.float32) + (lum.astype(np.float32) - out) * (0.5 * strength)).clip(0, 255).astype(np.uint8)


def shadow_map(alpha: Mask, kind: str, background: Image | None = None, strength: float = 1.0) -> Mask:
    """Shadow amount (0..1) for a subject mask, cast on the ground plane below it."""
    if kind == "none":
        return np.zeros(alpha.shape, np.float32)
    box = bbox(alpha)
    if box is None:
        return np.zeros(alpha.shape, np.float32)
    _, _, _, bh = box
    if kind == "contact":
        s = contact_shadow(alpha, opacity=0.55, height=0.06, blur=max(3.0, bh * 0.02))
    elif kind == "floating":
        # Object hovering: a soft, smaller shadow further down.
        base = contact_shadow(alpha, opacity=0.35, height=0.1, blur=max(6.0, bh * 0.05))
        shift = int(round(bh * 0.06))
        s = np.zeros_like(base)
        s[shift:] = base[: base.shape[0] - shift] if shift else base
    elif kind == "cast":
        angle = estimate_light_angle(background, alpha) if background is not None else 300.0
        s = np.maximum(contact_shadow(alpha, opacity=0.5, height=0.05, blur=max(3.0, bh * 0.02)), cast_shadow(alpha, angle, length=0.45, blur=max(6.0, bh * 0.04), opacity=0.35))
    else:
        raise ValueError(f"shadow must be one of: {', '.join(SHADOWS)}")
    # The shadow is under the subject: where the subject is opaque it is hidden anyway.
    return np.clip(s * strength, 0.0, 1.0).astype(np.float32)


def add_reflection(background: Image, fg: Image, alpha: Mask, opacity: float = 0.3, fade: float = 0.35) -> Image:
    """Glossy-floor reflection: the subject flipped below its base, fading out."""
    box = bbox(alpha)
    if box is None or opacity <= 0:
        return background
    x, y, w, h = box
    base = y + h
    H = alpha.shape[0]
    length = min(h, H - base)
    if length <= 2:
        return background
    src_a = alpha[base - length : base][::-1]
    src_rgb = fg[base - length : base, :, :3][::-1].astype(np.float32)
    ramp = np.clip(1.0 - np.linspace(0, 1, length, dtype=np.float32) / max(fade, 1e-3), 0, 1)[:, None]
    a = src_a * ramp * opacity
    out = background.copy()
    region = out[base : base + length, :, :3].astype(np.float32)
    out[base : base + length, :, :3] = np.clip(region * (1 - a[..., None]) + src_rgb * a[..., None], 0, 255).astype(np.uint8)
    return out


def composite(background: Image, fg: Image, alpha: Mask) -> Image:
    a = alpha.astype(np.float32)[..., None]
    out = background[..., :3].astype(np.float32) * (1 - a) + fg[..., :3].astype(np.float32) * a
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


def place(fg: Image, alpha: Mask, size: tuple[int, int], box: tuple[int, int, int, int]) -> tuple[Image, Mask]:
    """Draw fg/alpha into an empty canvas of `size` (h, w) at box = (x, y, w, h); parts outside are clipped."""
    H, W = size
    x, y, bw, bh = box
    bw, bh = max(1, bw), max(1, bh)
    interp = cv2.INTER_AREA if bw < fg.shape[1] else cv2.INTER_CUBIC
    fg_r = cv2.resize(fg[..., :3], (bw, bh), interpolation=interp)
    a_r = np.clip(cv2.resize(alpha.astype(np.float32), (bw, bh), interpolation=cv2.INTER_LINEAR), 0, 1)
    canvas = np.zeros((H, W, 3), np.uint8)
    amap = np.zeros((H, W), np.float32)
    x0, y0, x1, y1 = max(0, x), max(0, y), min(W, x + bw), min(H, y + bh)
    if x1 <= x0 or y1 <= y0:
        return canvas, amap
    canvas[y0:y1, x0:x1] = fg_r[y0 - y : y1 - y, x0 - x : x1 - x]
    amap[y0:y1, x0:x1] = a_r[y0 - y : y1 - y, x0 - x : x1 - x]
    return canvas, amap


def crop_to_alpha(fg: Image, alpha: Mask) -> tuple[Image, Mask, tuple[int, int, int, int]]:
    """Crop a cut-out to its visible pixels; returns the crop and its box (x, y, w, h) in the source."""
    box = bbox(alpha, threshold=0.05)
    if box is None:
        raise ValueError("No subject found in the image")
    x, y, w, h = box
    return fg[y : y + h, x : x + w], alpha[y : y + h, x : x + w], box


def apply_shadow_map(background: Image, shadow: Mask) -> Image:
    return apply_shadow(background, shadow)


FloatMask = npt.NDArray[np.float32]

"""Shadow synthesis for cut-outs placed on a new background (object swap, product photos, BG generator)."""

from __future__ import annotations

import math

import cv2
import numpy as np

from dsai.core.mask import bbox, feather
from dsai.core.types import Image, Mask


def estimate_light_angle(image: Image, mask: Mask | None = None) -> float:
    """Direction the light comes FROM, in degrees (0 = from the right, 90 = from below, image coordinates).

    Uses the mean brightness gradient of the background: brighter side = light side.
    """
    gray = cv2.cvtColor(image[..., :3], cv2.COLOR_RGB2GRAY).astype(np.float32)
    gray = cv2.GaussianBlur(gray, (0, 0), sigmaX=max(2.0, min(gray.shape) / 50.0))
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    keep = np.ones(gray.shape, dtype=bool) if mask is None else mask < 0.5
    if not keep.any():
        keep = np.ones(gray.shape, dtype=bool)
    mx, my = float(gx[keep].mean()), float(gy[keep].mean())
    if abs(mx) < 1e-6 and abs(my) < 1e-6:
        return 270.0  # no cue: assume light from above
    return math.degrees(math.atan2(my, mx)) % 360.0


def contact_shadow(mask: Mask, opacity: float = 0.6, height: float = 0.08, blur: float = 6.0) -> Mask:
    """Soft dark ellipse under the object's base (the shadow where it touches the ground)."""
    out = np.zeros(mask.shape, dtype=np.float32)
    box = bbox(mask)
    if box is None:
        return out
    x, y, w, h = box
    cx, cy = x + w / 2.0, y + h
    axes = (max(1, int(w * 0.55)), max(1, int(h * height)))
    cv2.ellipse(out, (int(cx), int(cy)), axes, 0, 0, 360, 1.0, -1, lineType=cv2.LINE_AA)
    return (feather(out, blur) * float(np.clip(opacity, 0.0, 1.0))).astype(np.float32)


def cast_shadow(mask: Mask, light_angle: float = 270.0, length: float = 0.5, blur: float = 12.0, opacity: float = 0.45) -> Mask:
    """Object silhouette flattened onto the ground and sheared away from the light.

    `length` is the shadow length relative to the object height. Opacity fades with distance from the base.
    """
    h_img, w_img = mask.shape
    out = np.zeros(mask.shape, dtype=np.float32)
    box = bbox(mask)
    if box is None:
        return out
    _, y, _, h = box
    base = y + h
    # Shadow points away from the light; horizontal shear from the light's horizontal component.
    rad = math.radians(light_angle)
    shear = -math.cos(rad) * 1.5
    squash = float(np.clip(length, 0.05, 2.0)) * 0.5
    # Forward affine about the base line: a pixel `d` px above the base moves to `d * squash` px above it,
    # shifted sideways by `shear * d * squash`:
    #   x' = x + k * (base - y) = x - k*y + k*base,   y' = base - squash * (base - y) = squash*y + base*(1 - squash)
    k = shear * squash
    m = np.float32([[1.0, -k, k * base], [0.0, squash, base * (1.0 - squash)]])
    flat = cv2.warpAffine(mask.astype(np.float32), m, (w_img, h_img), flags=cv2.INTER_LINEAR, borderValue=0.0)
    # Fade with distance from the base.
    rows = np.arange(h_img, dtype=np.float32)[:, None]
    reach = max(1.0, h * squash)
    fade = np.clip(1.0 - np.abs(base - rows) / reach, 0.0, 1.0)
    out = flat * fade
    out = feather(out, blur) * float(np.clip(opacity, 0.0, 1.0))
    # Never draw the shadow on top of the object itself.
    return (out * (1.0 - (mask >= 0.5))).astype(np.float32)


def apply_shadow(image: Image, shadow: Mask, color: tuple[int, int, int] = (0, 0, 0)) -> Image:
    """Darken `image` toward `color` by the shadow amount (multiply-like)."""
    s = shadow.astype(np.float32)[..., None]
    rgb = image[..., :3].astype(np.float32) * (1.0 - s) + np.asarray(color, dtype=np.float32) * s
    out = image.copy()
    out[..., :3] = np.clip(np.rint(rgb), 0, 255).astype(np.uint8)
    return out

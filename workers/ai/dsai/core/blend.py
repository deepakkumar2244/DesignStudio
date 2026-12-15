"""Blending: alpha composite, feathered paste, Poisson (seamlessClone) and Laplacian pyramid blend."""

from __future__ import annotations

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core.mask import bbox, feather, to_u8
from dsai.core.types import Image, Mask

FloatImage = npt.NDArray[np.float32]


def _f(image: Image) -> FloatImage:
    return image.astype(np.float32)


def _u8(image: FloatImage) -> Image:
    return np.clip(np.rint(image), 0, 255).astype(np.uint8)


def alpha_blend(background: Image, foreground: Image, mask: Mask) -> Image:
    """out = fg * m + bg * (1 - m). RGB only; images must have the same size."""
    m = mask.astype(np.float32)[..., None]
    out = _f(foreground[..., :3]) * m + _f(background[..., :3]) * (1.0 - m)
    return _u8(out)


def paste_feathered(background: Image, patch: Image, mask: Mask, feather_px: float = 4.0) -> Image:
    """Blend a same-size result into the original, only inside the (feathered) mask.

    Pixels where the mask is 0 stay byte-identical to `background`.
    """
    soft = feather(mask, feather_px) if feather_px > 0 else mask
    soft = np.where(dilate_zero(mask, feather_px), soft, 0.0).astype(np.float32)
    out = background.copy()
    rgb = alpha_blend(background, patch, soft)
    touched = soft > 0
    out[..., :3][touched] = rgb[touched]
    return out


def dilate_zero(mask: Mask, radius: float) -> npt.NDArray[np.bool_]:
    """Pixels within `radius` of the mask (the only ones a feathered paste may change)."""
    r = int(np.ceil(radius))
    hard = (mask > 0).astype(np.uint8)
    if r <= 0:
        return hard.astype(bool)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    return cv2.dilate(hard, k).astype(bool)


def poisson_blend(background: Image, foreground: Image, mask: Mask, mode: str = "normal") -> Image:
    """cv2.seamlessClone of `foreground` into `background` inside `mask` (same-size images, same place).

    mode: "normal" (NORMAL_CLONE) or "mixed" (MIXED_CLONE, keeps background texture where it is stronger).
    """
    box = bbox(mask)
    if box is None:
        return background.copy()
    h, w = background.shape[:2]
    m8 = to_u8((mask >= 0.5).astype(np.float32))
    # seamlessClone needs a margin; keep the mask 1 px away from the border.
    m8[0, :] = m8[-1, :] = 0
    m8[:, 0] = m8[:, -1] = 0
    box = bbox(m8.astype(np.float32) / 255.0)
    if box is None:
        return background.copy()
    x, y, bw, bh = box
    center = (x + bw // 2, y + bh // 2)
    flag = cv2.MIXED_CLONE if mode == "mixed" else cv2.NORMAL_CLONE
    bg = np.ascontiguousarray(background[..., :3])
    fg = np.ascontiguousarray(foreground[..., :3])
    try:
        rgb = cv2.seamlessClone(fg, bg, m8, center, flag)
    except cv2.error:
        return alpha_blend(background, foreground, feather(mask, 3))
    if background.shape[2] == 4:
        return np.dstack([rgb, background[..., 3]])
    assert rgb.shape[:2] == (h, w)
    return rgb


def _pyramids(img: FloatImage, levels: int) -> list[FloatImage]:
    gauss = [img]
    for _ in range(levels):
        gauss.append(cv2.pyrDown(gauss[-1]))
    lap = []
    for i in range(levels):
        size = (gauss[i].shape[1], gauss[i].shape[0])
        lap.append(gauss[i] - cv2.pyrUp(gauss[i + 1], dstsize=size))
    lap.append(gauss[-1])
    return lap


def laplacian_blend(a: Image, b: Image, mask: Mask, levels: int = 5) -> Image:
    """Multi-band blend: low frequencies mix over a wide seam, details over a narrow one. mask=1 takes `b`."""
    h, w = a.shape[:2]
    levels = max(1, min(levels, int(np.log2(max(2, min(h, w)))) - 1))
    la = _pyramids(_f(a[..., :3]), levels)
    lb = _pyramids(_f(b[..., :3]), levels)
    gm = [mask.astype(np.float32)]
    for _ in range(levels):
        gm.append(cv2.pyrDown(gm[-1]))
    blended = [pa * (1.0 - m[..., None]) + pb * m[..., None] for pa, pb, m in zip(la, lb, gm, strict=True)]
    out = blended[-1]
    for i in range(levels - 1, -1, -1):
        size = (blended[i].shape[1], blended[i].shape[0])
        out = cv2.pyrUp(out, dstsize=size) + blended[i]
    return _u8(out)


def composite_rgba(background: Image, layer: Image, x: int = 0, y: int = 0) -> Image:
    """Draw an RGBA `layer` over `background` at (x, y) with standard 'over' alpha compositing."""
    out = background.copy()
    h, w = background.shape[:2]
    lh, lw = layer.shape[:2]
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(w, x + lw), min(h, y + lh)
    if x0 >= x1 or y0 >= y1:
        return out
    crop = layer[y0 - y : y1 - y, x0 - x : x1 - x]
    alpha = crop[..., 3:4].astype(np.float32) / 255.0
    region = out[y0:y1, x0:x1]
    region[..., :3] = _u8(_f(crop[..., :3]) * alpha + _f(region[..., :3]) * (1.0 - alpha))
    if out.shape[2] == 4:
        a_bg = region[..., 3:4].astype(np.float32) / 255.0
        region[..., 3:4] = _u8((alpha + a_bg * (1.0 - alpha)) * 255.0)
    return out

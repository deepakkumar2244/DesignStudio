"""Cutout helpers: classical segmentation (GrabCut), alpha refinement and foreground colour estimation.

- grabcut_mask: Tier 0 subject mask, no model (docs/SELF_HOSTED_AI.md 2.1).
- refine_alpha: trimap from a coarse mask; sure areas stay 0/1, the unknown band follows image edges
  (guided filter). Gives soft hair edges without a matting model.
- estimate_foreground: "blur fusion" foreground colour estimation (Forte & Pitie 2021, the method
  pymatting uses) to remove the old background's colour from semi-transparent edge pixels.
"""

from __future__ import annotations

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core.mask import bbox, guided_filter, trimap
from dsai.core.types import Image, Mask

FloatImage = npt.NDArray[np.float32]


def _work_scale(h: int, w: int, max_side: int) -> float:
    return min(1.0, max_side / max(h, w))


def grabcut_mask(
    image: Image,
    rect: tuple[int, int, int, int] | None = None,
    hint: Mask | None = None,
    iterations: int = 5,
    max_side: int = 640,
) -> Mask:
    """Subject mask with cv2.grabCut. `rect` = (x0, y0, x1, y1) around the subject (default: centred, 6 % margins).

    `hint` (optional, same size as the image): 1 = surely subject, painted by the user.
    """
    h, w = image.shape[:2]
    s = _work_scale(h, w, max_side)
    sw, sh = max(8, round(w * s)), max(8, round(h * s))
    small = cv2.resize(image[..., :3], (sw, sh), interpolation=cv2.INTER_AREA)
    bgr = np.ascontiguousarray(small[..., ::-1])
    if rect is None:
        mx, my = max(1, round(sw * 0.06)), max(1, round(sh * 0.06))
        r = (mx, my, sw - 2 * mx, sh - 2 * my)
    else:
        x0, y0, x1, y1 = rect
        sx, sy = sw / w, sh / h
        left, top = min(sw - 2, max(0, round(x0 * sx))), min(sh - 2, max(0, round(y0 * sy)))
        right, bottom = min(sw, max(left + 2, round(x1 * sx))), min(sh, max(top + 2, round(y1 * sy)))
        r = (left, top, right - left, bottom - top)
        if r == (0, 0, sw, sh):
            r = (1, 1, sw - 2, sh - 2)
    gc = np.zeros((sh, sw), np.uint8)
    bgd, fgd = np.zeros((1, 65), np.float64), np.zeros((1, 65), np.float64)
    seeds = np.zeros((sh, sw), dtype=bool)
    if hint is not None:
        # Nearest-neighbour can miss a tiny stroke when downscaling. Preserve any painted coverage.
        interpolation = cv2.INTER_AREA if s < 1 else cv2.INTER_NEAREST
        seeds = cv2.resize((hint >= 0.5).astype(np.float32), (sw, sh), interpolation=interpolation) > 0
    if seeds.any() and not seeds.all():
        # A stroke is a foreground seed, not an outline. Let nearby colors compete for the mask.
        gc.fill(cv2.GC_PR_BGD)
        x, y, rw, rh = r
        gc[y : y + rh, x : x + rw] = cv2.GC_PR_FGD
        gc[[0, -1], :] = cv2.GC_BGD
        gc[:, [0, -1]] = cv2.GC_BGD
        gc[seeds] = cv2.GC_FGD
        cv2.grabCut(bgr, gc, None, bgd, fgd, iterations, cv2.GC_INIT_WITH_MASK)
    else:
        cv2.grabCut(bgr, gc, r, bgd, fgd, iterations, cv2.GC_INIT_WITH_RECT)
    fg = np.where((gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD), 1.0, 0.0).astype(np.float32)
    # Keep the largest connected parts only (removes specks), then smooth.
    n, labels, stats, _ = cv2.connectedComponentsWithStats((fg > 0.5).astype(np.uint8), connectivity=8)
    if n > 1:
        areas = stats[1:, cv2.CC_STAT_AREA]
        keep = 1 + np.flatnonzero(areas >= max(64, 0.05 * areas.max()))
        seeded_labels = np.unique(labels[seeds])
        keep = np.union1d(keep, seeded_labels[seeded_labels != 0])
        fg = np.isin(labels, keep).astype(np.float32)
    fg = cv2.GaussianBlur(fg, (0, 0), 1.0)
    return np.clip(cv2.resize(fg, (w, h), interpolation=cv2.INTER_LINEAR), 0, 1).astype(np.float32)


def refine_alpha(image: Image, prob: Mask, band: int | None = None, keep_soft: bool = True) -> Mask:
    """Snap a coarse foreground probability to the image's edges.

    Sure foreground / background (well inside / outside the 0.5 contour) become exactly 1 / 0; only the
    band around the contour is recomputed with a guided filter, so hair and fur stay soft.
    """
    h, w = image.shape[:2]
    if band is None:
        band = max(3, round(min(h, w) / 160))
    tri = trimap(prob, inner=band, outer=band)
    gf = guided_filter(image, prob, radius=max(4, band * 2), eps=1e-4)
    soft = gf if keep_soft else (gf >= 0.5).astype(np.float32)
    alpha = np.where(tri == 1.0, 1.0, np.where(tri == 0.0, 0.0, soft)).astype(np.float32)
    return np.clip(alpha, 0.0, 1.0)


def _blur(x: FloatImage, r: int) -> FloatImage:
    k = 2 * r + 1
    return cv2.blur(x, (k, k), borderType=cv2.BORDER_REFLECT)


def _fuse(f: FloatImage, b: FloatImage, img: FloatImage, a: FloatImage, r: int) -> tuple[FloatImage, FloatImage]:
    a3 = a[..., None]
    ba = _blur(a, r)[..., None]
    bf = _blur(f * a3, r) / (ba + 1e-5)
    bb = _blur(b * (1.0 - a3), r) / ((1.0 - ba) + 1e-5)
    f2 = bf + a3 * (img - a3 * bf - (1.0 - a3) * bb)
    return np.clip(f2, 0.0, 1.0).astype(np.float32), bb.astype(np.float32)


def estimate_foreground(image: Image, alpha: Mask) -> Image:
    """Foreground colours without the old background mixed into soft edges (RGB uint8)."""
    img = image[..., :3].astype(np.float32) / 255.0
    a = alpha.astype(np.float32)
    f, b = _fuse(img, img, img, a, 90)
    f, _ = _fuse(f, b, img, a, 6)
    # Only edge pixels change: solid foreground keeps its exact colours.
    out = np.where((a >= 0.999)[..., None], img, f)
    return np.clip(out * 255.0 + 0.5, 0, 255).astype(np.uint8)


def subject_rect(hint: Mask | None, h: int, w: int) -> tuple[int, int, int, int] | None:
    """Box around a user hint (painted region), padded a little; None = no hint."""
    if hint is None:
        return None
    b = bbox(hint)
    if b is None:
        return None
    x0, y0, bw, bh = b
    x1, y1 = x0 + bw, y0 + bh
    px, py = round((x1 - x0) * 0.05) + 2, round((y1 - y0) * 0.05) + 2
    return max(0, x0 - px), max(0, y0 - py), min(w, x1 + px), min(h, y1 + py)


def parse_hex_color(value: str) -> tuple[int, int, int]:
    v = value.strip().lstrip("#")
    if len(v) == 3:
        v = "".join(c * 2 for c in v)
    if len(v) != 6 or any(c not in "0123456789abcdefABCDEF" for c in v):
        raise ValueError(f"Not a colour: {value!r}")
    return int(v[0:2], 16), int(v[2:4], 16), int(v[4:6], 16)

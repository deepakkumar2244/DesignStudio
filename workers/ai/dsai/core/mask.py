"""Mask utilities shared by every feature that works on a region."""

from __future__ import annotations

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core.types import Image, Mask


def to_mask(arr: npt.NDArray[np.generic], threshold: float | None = None) -> Mask:
    """Any 8-bit / float / bool array (or the alpha of an RGBA image) to a float32 [0, 1] mask."""
    a = np.asarray(arr)
    if a.ndim == 3:
        a = a[..., 3] if a.shape[2] == 4 else a[..., 0]
    if a.dtype == np.bool_:
        m = a.astype(np.float32)
    elif np.issubdtype(a.dtype, np.integer):
        m = a.astype(np.float32) / 255.0
    else:
        m = np.clip(a.astype(np.float32), 0.0, 1.0)
    if threshold is not None:
        m = (m >= threshold).astype(np.float32)
    return m


def to_u8(mask: Mask) -> npt.NDArray[np.uint8]:
    return np.clip(np.rint(mask * 255.0), 0, 255).astype(np.uint8)


def _disc(radius: int) -> npt.NDArray[np.uint8]:
    size = 2 * radius + 1
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))


def dilate(mask: Mask, radius: int) -> Mask:
    if radius <= 0:
        return mask.astype(np.float32, copy=True)
    return cv2.dilate(mask.astype(np.float32), _disc(radius))


def erode(mask: Mask, radius: int) -> Mask:
    if radius <= 0:
        return mask.astype(np.float32, copy=True)
    return cv2.erode(mask.astype(np.float32), _disc(radius), borderType=cv2.BORDER_REPLICATE)


def grow(mask: Mask, pixels: int) -> Mask:
    """Positive = grow (dilate), negative = shrink (erode)."""
    return dilate(mask, pixels) if pixels >= 0 else erode(mask, -pixels)


def feather(mask: Mask, radius: float) -> Mask:
    """Soft edge: Gaussian blur with sigma = radius / 2."""
    if radius <= 0:
        return mask.astype(np.float32, copy=True)
    sigma = radius / 2.0
    return np.clip(cv2.GaussianBlur(mask.astype(np.float32), (0, 0), sigmaX=sigma, sigmaY=sigma), 0.0, 1.0)


def invert(mask: Mask) -> Mask:
    return (1.0 - mask).astype(np.float32)


def bbox(mask: Mask, threshold: float = 0.5) -> tuple[int, int, int, int] | None:
    """(x, y, w, h) of the selected area, or None when empty."""
    ys, xs = np.nonzero(mask >= threshold)
    if len(xs) == 0:
        return None
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())
    return x0, y0, x1 - x0 + 1, y1 - y0 + 1


def padded_box(mask: Mask, pad: float = 0.25, min_pad: int = 16, square: bool = False) -> tuple[int, int, int, int] | None:
    """Bounding box grown by `pad` (fraction of its size, at least `min_pad` px), clamped to the image.

    Used to crop context around a mask before running a model at a fixed size (LaMa at 512, etc.).
    """
    box = bbox(mask)
    if box is None:
        return None
    h, w = mask.shape[:2]
    x, y, bw, bh = box
    px = max(min_pad, int(bw * pad))
    py = max(min_pad, int(bh * pad))
    x0, y0, x1, y1 = x - px, y - py, x + bw + px, y + bh + py
    if square:
        side = max(x1 - x0, y1 - y0)
        cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
        x0, x1 = cx - side // 2, cx - side // 2 + side
        y0, y1 = cy - side // 2, cy - side // 2 + side
    x0, y0 = max(0, x0), max(0, y0)
    x1, y1 = min(w, x1), min(h, y1)
    return x0, y0, x1 - x0, y1 - y0


def trimap(mask: Mask, inner: int = 6, outer: int = 6) -> Mask:
    """1 = sure foreground, 0 = sure background, 0.5 = unknown band (input for alpha matting)."""
    hard = (mask >= 0.5).astype(np.float32)
    fg = erode(hard, inner)
    possible = dilate(hard, outer)
    tri = np.full(mask.shape, 0.5, dtype=np.float32)
    tri[fg >= 0.5] = 1.0
    tri[possible < 0.5] = 0.0
    return tri


def _box(x: npt.NDArray[np.float32], r: int) -> npt.NDArray[np.float32]:
    return cv2.boxFilter(x, -1, (2 * r + 1, 2 * r + 1), normalize=True, borderType=cv2.BORDER_REFLECT)


def guided_filter(guide: Image, mask: Mask, radius: int = 8, eps: float = 1e-3) -> Mask:
    """Edge-aware mask refinement (He et al.). Uses cv2.ximgproc when present, else a grayscale-guide version."""
    src = mask.astype(np.float32)
    g = guide[..., :3]
    ximgproc = getattr(cv2, "ximgproc", None)
    if ximgproc is not None:
        out = ximgproc.guidedFilter(guide=g, src=src, radius=radius, eps=eps * 255.0 * 255.0)
        return np.clip(out, 0.0, 1.0).astype(np.float32)
    gray = cv2.cvtColor(g, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
    mean_i = _box(gray, radius)
    mean_p = _box(src, radius)
    cov_ip = _box(gray * src, radius) - mean_i * mean_p
    var_i = _box(gray * gray, radius) - mean_i * mean_i
    a = cov_ip / (var_i + eps)
    b = mean_p - a * mean_i
    return np.clip(_box(a, radius) * gray + _box(b, radius), 0.0, 1.0).astype(np.float32)


def refine_edges(guide: Image, mask: Mask, radius: int = 8, eps: float = 1e-3, upscale_from: tuple[int, int] | None = None) -> Mask:
    """Upscale a low-res model mask to the image size (if needed), then snap its edges to image edges."""
    h, w = guide.shape[:2]
    m = mask
    if upscale_from is not None or m.shape[:2] != (h, w):
        m = cv2.resize(m.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
    return guided_filter(guide, m, radius, eps)


def fill_polygon(shape: tuple[int, int], points: list[tuple[float, float]]) -> Mask:
    """Mask from a lasso / polygon in pixel coordinates."""
    m = np.zeros(shape, dtype=np.uint8)
    if len(points) >= 3:
        pts = np.round(np.asarray(points, dtype=np.float32)).astype(np.int32)
        cv2.fillPoly(m, [pts], 255, lineType=cv2.LINE_AA)
    return to_mask(m)

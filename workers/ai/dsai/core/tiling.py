"""Process large images in overlapping tiles and blend the seams (used by upscale, inpaint, depth...)."""

from __future__ import annotations

from collections.abc import Callable

import numpy as np
import numpy.typing as npt

FloatArray = npt.NDArray[np.float32]
TileFn = Callable[[npt.NDArray[np.generic]], npt.NDArray[np.generic]]


def tile_starts(length: int, tile: int, overlap: int) -> list[int]:
    """Start offsets so tiles of size `tile` cover [0, length) with at least `overlap` px shared."""
    if tile <= overlap:
        raise ValueError("tile must be larger than overlap")
    if length <= tile:
        return [0]
    step = tile - overlap
    starts = list(range(0, length - tile, step))
    starts.append(length - tile)
    return starts


def _ramp(length: int, overlap: int, at_start: bool, at_end: bool) -> FloatArray:
    """1-D weight: linear fade over `overlap` px on inner edges, 1 elsewhere (never 0, so no holes)."""
    w = np.ones(length, dtype=np.float32)
    if overlap > 0:
        ramp = (np.arange(overlap, dtype=np.float32) + 1.0) / (overlap + 1.0)
        n = min(overlap, length)
        if not at_start:
            w[:n] = ramp[:n]
        if not at_end:
            w[length - n :] = np.minimum(w[length - n :], ramp[:n][::-1])
    return w


def process_tiled(image: npt.NDArray[np.generic], fn: TileFn, tile: int = 512, overlap: int = 32, scale: int = 1) -> npt.NDArray[np.float32]:
    """Run `fn` on overlapping tiles of `image` (H x W [x C]) and blend the results.

    `fn` gets a tile and must return it scaled by `scale` (e.g. 4 for a 4x upscaler). Returns float32.
    """
    h, w = image.shape[:2]
    ys = tile_starts(h, tile, overlap)
    xs = tile_starts(w, tile, overlap)
    out: npt.NDArray[np.float32] | None = None
    weight = np.zeros((h * scale, w * scale), dtype=np.float32)
    for y in ys:
        for x in xs:
            th, tw = min(tile, h), min(tile, w)
            piece = np.asarray(fn(image[y : y + th, x : x + tw]), dtype=np.float32)
            if piece.shape[:2] != (th * scale, tw * scale):
                raise ValueError(f"tile function returned {piece.shape[:2]}, expected {(th * scale, tw * scale)}")
            if out is None:
                out = np.zeros((h * scale, w * scale, *piece.shape[2:]), dtype=np.float32)
            wy = _ramp(th * scale, overlap * scale, y == 0, y + th >= h)
            wx = _ramp(tw * scale, overlap * scale, x == 0, x + tw >= w)
            wt = np.outer(wy, wx)
            sy, sx = y * scale, x * scale
            region = (slice(sy, sy + th * scale), slice(sx, sx + tw * scale))
            if piece.ndim == 3:
                out[region] += piece * wt[..., None]
            else:
                out[region] += piece * wt
            weight[region] += wt
    assert out is not None
    if out.ndim == 3:
        return out / weight[..., None]
    return out / weight

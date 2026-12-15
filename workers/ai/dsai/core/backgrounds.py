"""Procedural backgrounds (docs/SELF_HOSTED_AI.md 2.5, Tier 0): our own generators, no stock images.

Every generator returns a float32 RGB image (0..255) of the requested size, deterministic for a seed.
"""

from __future__ import annotations

from collections.abc import Callable

import cv2
import numpy as np
import numpy.typing as npt

FloatImage = npt.NDArray[np.float32]
RGB = tuple[int, int, int]


def _mix(c1: RGB, c2: RGB, t: npt.NDArray[np.float32]) -> FloatImage:
    a, b = np.asarray(c1, np.float32), np.asarray(c2, np.float32)
    return (a + (b - a) * np.clip(t, 0.0, 1.0)[..., None]).astype(np.float32)


def _lighter(c: RGB, k: float) -> RGB:
    return tuple(int(round(v + (255 - v) * k)) for v in c)  # type: ignore[return-value]


def solid(h: int, w: int, c1: RGB, c2: RGB, seed: int = 0) -> FloatImage:
    out = np.empty((h, w, 3), np.float32)
    out[:] = c1
    return out


def studio(h: int, w: int, c1: RGB, c2: RGB, seed: int = 0) -> FloatImage:
    """Photo-studio sweep: wall gradient c1 → c2 that curves into a lighter floor, soft vignette."""
    y = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    x = np.linspace(-1.0, 1.0, w, dtype=np.float32)[None, :]
    horizon = 0.7
    wall = _mix(c1, c2, np.broadcast_to(y / horizon, (h, w)))
    floor_t = np.clip((y - horizon) / (1 - horizon), 0, 1)
    floor = _mix(c2, _lighter(c2, 0.25), np.broadcast_to(floor_t, (h, w)))
    # Smooth curve instead of a hard horizon line.
    k = np.clip((y - horizon + 0.06) / 0.12, 0, 1)
    k = k * k * (3 - 2 * k)
    img = wall * (1 - k[..., None]) + floor * k[..., None]
    vignette = 1.0 - 0.18 * (x**2) - 0.08 * ((y - 0.45) ** 2)
    return np.clip(img * vignette[..., None], 0, 255).astype(np.float32)


def radial(h: int, w: int, c1: RGB, c2: RGB, seed: int = 0) -> FloatImage:
    """Radial light: bright c1 centre (slightly above the middle) fading to c2."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cx, cy = w * 0.5, h * 0.42
    r = np.sqrt(((xx - cx) / w) ** 2 + ((yy - cy) / h) ** 2) / 0.75
    return _mix(c1, c2, r)


def bokeh(h: int, w: int, c1: RGB, c2: RGB, seed: int = 0) -> FloatImage:
    """Out-of-focus lights: gradient base with soft, semi-transparent discs."""
    rng = np.random.default_rng(seed)
    base = radial(h, w, c2, c1)
    light = np.zeros((h, w), np.float32)
    s = min(h, w)
    for _ in range(int(18 + 10 * rng.random())):
        r = int(s * (0.03 + 0.09 * rng.random()))
        cv2.circle(light, (int(rng.random() * w), int(rng.random() * h)), r, float(0.25 + 0.5 * rng.random()), -1, cv2.LINE_AA)
    light = cv2.GaussianBlur(light, (0, 0), max(1.0, s * 0.012))
    glow = np.asarray(_lighter(c1, 0.7), np.float32)
    out = base + (glow - base) * np.clip(light, 0, 1)[..., None]
    return np.clip(out, 0, 255).astype(np.float32)


def noise(h: int, w: int, c1: RGB, c2: RGB, seed: int = 0) -> FloatImage:
    """Soft fractal value noise (Perlin-like clouds / paper / concrete) between c1 and c2."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), np.float32)
    amp, total = 1.0, 0.0
    for octave in range(5):
        cells = 3 * 2**octave
        grid = rng.random((cells + 1, int(cells * w / max(h, 1)) + 2)).astype(np.float32)
        acc += amp * cv2.resize(grid, (w, h), interpolation=cv2.INTER_CUBIC)
        total += amp
        amp *= 0.5
    acc /= total
    acc = (acc - acc.min()) / max(float(acc.max() - acc.min()), 1e-6)
    return _mix(c1, c2, acc)


def dots(h: int, w: int, c1: RGB, c2: RGB, seed: int = 0) -> FloatImage:
    """Polka-dot pattern: c2 dots on c1."""
    out = solid(h, w, c1, c2)
    mask = np.zeros((h, w), np.float32)
    step = max(12, min(h, w) // 14)
    for row, y in enumerate(range(step // 2, h + step, step)):
        for x in range((step // 2) * (row % 2), w + step, step):
            cv2.circle(mask, (x, y), max(2, step // 5), 1.0, -1, cv2.LINE_AA)
    return out + (np.asarray(c2, np.float32) - out) * mask[..., None]


def stripes(h: int, w: int, c1: RGB, c2: RGB, seed: int = 0) -> FloatImage:
    """Soft diagonal stripes."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    period = max(16.0, min(h, w) / 10)
    t = 0.5 + 0.5 * np.sin((xx + yy) * (2 * np.pi / period))
    t = np.clip((t - 0.5) * 6 + 0.5, 0, 1)
    return _mix(c1, c2, t)


GENERATORS: dict[str, Callable[..., FloatImage]] = {
    "color": solid,
    "studio": studio,
    "radial": radial,
    "bokeh": bokeh,
    "noise": noise,
    "dots": dots,
    "stripes": stripes,
}

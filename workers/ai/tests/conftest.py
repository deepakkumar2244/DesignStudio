from __future__ import annotations

import numpy as np
import pytest


@pytest.fixture
def gradient_image() -> np.ndarray:
    """64x96 RGB: horizontal red ramp, vertical green ramp, constant blue."""
    h, w = 64, 96
    x = np.linspace(0, 255, w, dtype=np.float32)[None, :].repeat(h, 0)
    y = np.linspace(0, 255, h, dtype=np.float32)[:, None].repeat(w, 1)
    b = np.full((h, w), 90, np.float32)
    return np.dstack([x, y, b]).round().astype(np.uint8)


@pytest.fixture
def square_mask() -> np.ndarray:
    m = np.zeros((64, 96), np.float32)
    m[20:44, 30:60] = 1.0
    return m

from __future__ import annotations

import cv2
import numpy as np
import pytest

from dsai.core import imageio


def _png(arr: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", arr)
    assert ok
    return buf.tobytes()


def _expected() -> np.ndarray:
    m = np.zeros((8, 10), np.float32)
    m[2:6, 3:7] = 1.0
    return m


def test_grayscale_mask() -> None:
    assert np.array_equal(imageio.decode_mask(_png((_expected() * 255).astype(np.uint8))), _expected())


def test_opaque_rgba_mask_from_a_browser_canvas_uses_gray_values() -> None:
    gray = (_expected() * 255).astype(np.uint8)
    bgra = np.dstack([gray, gray, gray, np.full_like(gray, 255)])
    assert np.array_equal(imageio.decode_mask(_png(bgra)), _expected())


def test_transparent_rgba_mask_uses_alpha() -> None:
    alpha = (_expected() * 255).astype(np.uint8)
    bgra = np.dstack([np.full_like(alpha, 255)] * 3 + [alpha])
    assert np.array_equal(imageio.decode_mask(_png(bgra)), _expected())


def test_rgb_mask() -> None:
    gray = (_expected() * 255).astype(np.uint8)
    assert np.array_equal(imageio.decode_mask(_png(np.dstack([gray] * 3))), _expected())


def test_image_roundtrip_keeps_rgb_order_and_alpha() -> None:
    rgba = np.zeros((4, 4, 4), np.uint8)
    rgba[..., 0] = 200  # red
    rgba[..., 3] = 128
    out = imageio.decode(imageio.encode_png(rgba))
    assert out.shape == (4, 4, 4) and out[0, 0].tolist() == [200, 0, 0, 128]


def test_bad_bytes() -> None:
    with pytest.raises(imageio.ImageDecodeError):
        imageio.decode(b"nope")
    with pytest.raises(imageio.ImageDecodeError):
        imageio.decode_mask(b"nope")

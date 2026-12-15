"""Decode / encode images as RGB(A) numpy arrays (OpenCV uses BGR internally)."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

from dsai.core.mask import to_mask, to_u8
from dsai.core.types import Image, Mask

MAX_PIXELS = 50_000_000  # refuse decompression bombs


class ImageDecodeError(ValueError):
    pass


def decode(data: bytes) -> Image:
    arr = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if arr is None:
        raise ImageDecodeError("Not a supported image (PNG, JPEG, WebP)")
    if arr.dtype != np.uint8:
        arr = (arr / 257).astype(np.uint8) if arr.dtype == np.uint16 else arr.astype(np.uint8)
    if arr.shape[0] * arr.shape[1] > MAX_PIXELS:
        raise ImageDecodeError("Image is too large")
    if arr.ndim == 2:
        return cv2.cvtColor(arr, cv2.COLOR_GRAY2RGB)
    if arr.shape[2] == 4:
        return cv2.cvtColor(arr, cv2.COLOR_BGRA2RGBA)
    return cv2.cvtColor(arr, cv2.COLOR_BGR2RGB)


def decode_mask(data: bytes) -> Mask:
    """Mask from a grayscale PNG (white = selected), or from the alpha channel of a transparent RGBA PNG.

    Browsers always encode canvases as RGBA; an RGBA mask whose alpha is fully opaque carries the
    selection in its gray values, not in its alpha.
    """
    arr = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if arr is None:
        raise ImageDecodeError("Mask is not a supported image")
    if arr.dtype != np.uint8:
        arr = (arr / 257).astype(np.uint8) if arr.dtype == np.uint16 else arr.astype(np.uint8)
    if arr.ndim == 3 and arr.shape[2] == 4:
        alpha = arr[..., 3]
        if alpha.min() < 255:
            return to_mask(alpha)
        arr = arr[..., :3]
    if arr.ndim == 3:
        arr = cv2.cvtColor(arr, cv2.COLOR_BGR2GRAY)
    return to_mask(arr)


def encode_png(image: Image) -> bytes:
    if image.ndim == 2:
        bgr = image
    elif image.shape[2] == 4:
        bgr = cv2.cvtColor(image, cv2.COLOR_RGBA2BGRA)
    else:
        bgr = cv2.cvtColor(image, cv2.COLOR_RGB2BGR)
    ok, buf = cv2.imencode(".png", bgr)
    if not ok:
        raise ValueError("PNG encoding failed")
    return buf.tobytes()


def encode_mask_png(mask: Mask) -> bytes:
    ok, buf = cv2.imencode(".png", to_u8(mask))
    if not ok:
        raise ValueError("PNG encoding failed")
    return buf.tobytes()


def read(path: Path) -> Image:
    return decode(path.read_bytes())


def write_png(path: Path, image: Image) -> None:
    path.write_bytes(encode_png(image))

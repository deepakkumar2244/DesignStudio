"""Thin wrappers around the open models we run ourselves (ONNX Runtime on CPU).

Every wrapper takes and returns our standard types (RGB uint8 images, float32 masks in [0, 1]) and loads
its model through the shared ModelCache, so a model is read from disk once per process.
"""

from __future__ import annotations

import hashlib
import threading
from collections import OrderedDict
from typing import Any

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core.model_cache import ModelCache
from dsai.core.types import Image, Mask

_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
_STD = np.array([0.229, 0.224, 0.225], np.float32)


def _rgb(image: Image) -> Image:
    return image[..., :3] if image.ndim == 3 else cv2.cvtColor(image, cv2.COLOR_GRAY2RGB)


def _imagenet_blob(image: Image, width: int, height: int) -> npt.NDArray[np.float32]:
    x = cv2.resize(_rgb(image), (width, height), interpolation=cv2.INTER_AREA if image.shape[1] > width else cv2.INTER_LINEAR)
    x = (x.astype(np.float32) / 255.0 - _MEAN) / _STD
    return np.ascontiguousarray(x.transpose(2, 0, 1)[None])


def _sigmoid(x: npt.NDArray[np.float32]) -> npt.NDArray[np.float32]:
    return (1.0 / (1.0 + np.exp(-np.clip(x, -40, 40)))).astype(np.float32)


def _to_size(prob: npt.NDArray[np.float32], width: int, height: int) -> Mask:
    return np.clip(cv2.resize(prob.astype(np.float32), (width, height), interpolation=cv2.INTER_LINEAR), 0.0, 1.0).astype(np.float32)


# --- Salient object segmentation -------------------------------------------------------------------


def birefnet_mask(image: Image, cache: ModelCache, model_id: str = "birefnet-lite-fp32") -> Mask:
    """Foreground probability from BiRefNet-lite (MIT), 1024 px input, upscaled to the image size."""
    session: Any = cache.get(model_id)
    h, w = image.shape[:2]
    blob = _imagenet_blob(image, 1024, 1024)
    out = session.run(None, {session.get_inputs()[0].name: blob})[0][0, 0]
    prob = out if 0.0 <= float(out.min()) and float(out.max()) <= 1.0 else _sigmoid(out)
    return _to_size(prob, w, h)


def u2netp_mask(image: Image, cache: ModelCache) -> Mask:
    """Foreground probability from U²-Netp (Apache-2.0), 320 px input: a small, fast fallback."""
    session: Any = cache.get("u2netp")
    h, w = image.shape[:2]
    rgb = _rgb(image).astype(np.float32)
    rgb = rgb / max(float(rgb.max()), 1e-6) * 255.0
    blob = _imagenet_blob(rgb.astype(np.uint8), 320, 320)
    d0 = session.run(None, {session.get_inputs()[0].name: blob})[0][0, 0]
    lo, hi = float(d0.min()), float(d0.max())
    prob = (d0 - lo) / max(hi - lo, 1e-6)
    return _to_size(prob, w, h)


# --- Inpainting -------------------------------------------------------------------------------------

LAMA_SIZE = 512


def lama_inpaint(image: Image, mask: Mask, cache: ModelCache) -> Image:
    """LaMa (Apache-2.0) on a 512x512 version of `image`; returns an RGB image of the same size as `image`.

    The model is the OpenCV Zoo export: BGR input in [0, 1], binary mask, BGR output in [0, 255].
    """
    session: Any = cache.get("lama")
    h, w = image.shape[:2]
    rgb = _rgb(image)
    small = cv2.resize(rgb, (LAMA_SIZE, LAMA_SIZE), interpolation=cv2.INTER_AREA)
    m = cv2.resize(mask.astype(np.float32), (LAMA_SIZE, LAMA_SIZE), interpolation=cv2.INTER_LINEAR)
    m = (m > 0.1).astype(np.float32)
    bgr = small[..., ::-1].astype(np.float32) / 255.0
    feed = {"image": np.ascontiguousarray(bgr.transpose(2, 0, 1)[None]), "mask": m[None, None]}
    out = session.run(None, feed)[0][0].transpose(1, 2, 0)
    if float(out.max()) <= 1.5:  # some exports return [0, 1]
        out = out * 255.0
    out_rgb = np.clip(out[..., ::-1], 0, 255).astype(np.uint8)
    return cv2.resize(out_rgb, (w, h), interpolation=cv2.INTER_CUBIC)


# --- SAM 2.1 (click select) -------------------------------------------------------------------------

SAM_SIZE = 1024


class SamEmbeddings:
    """Image embeddings per image (by content hash), kept for the last few images: clicks are then instant."""

    def __init__(self, capacity: int = 4) -> None:
        self._items: OrderedDict[str, dict[str, npt.NDArray[np.float32]]] = OrderedDict()
        self._lock = threading.Lock()
        self.capacity = capacity

    @staticmethod
    def key(image: Image) -> str:
        h = hashlib.sha1(np.ascontiguousarray(image[..., :3]).tobytes())
        h.update(str(image.shape).encode())
        return h.hexdigest()

    def get(self, image: Image, cache: ModelCache) -> dict[str, npt.NDArray[np.float32]]:
        k = self.key(image)
        with self._lock:
            if k in self._items:
                self._items.move_to_end(k)
                return self._items[k]
        encoder: Any = cache.get("sam2.1-tiny", loader=_sam_loader("vision_encoder.onnx"), key="encoder")
        blob = _imagenet_blob(image, SAM_SIZE, SAM_SIZE)
        outs = encoder.run(None, {"pixel_values": blob})
        names = [o.name for o in encoder.get_outputs()]
        emb = dict(zip(names, outs, strict=True))
        with self._lock:
            self._items[k] = emb
            while len(self._items) > self.capacity:
                self._items.popitem(last=False)
        return emb


def _sam_loader(filename: str) -> Any:
    def load(model: Any, root: Any) -> Any:
        import onnxruntime as ort

        f = next(f for f in model.files if f.path.endswith(filename))
        options = ort.SessionOptions()
        options.log_severity_level = 3
        return ort.InferenceSession(str(f.local_path(root)), options, providers=["CPUExecutionProvider"])

    return load


_sam_embeddings = SamEmbeddings()


def sam_mask(
    image: Image,
    points: list[tuple[float, float, int]],
    cache: ModelCache,
    box: tuple[float, float, float, float] | None = None,
) -> tuple[Mask, float]:
    """Mask for the clicked object. points = (x, y, label) in image pixels, label 1 = include, 0 = exclude.

    Returns the soft mask at image size and the model's quality score for it.
    """
    if not points and box is None:
        raise ValueError("Click on the object (or draw a box) first")
    h, w = image.shape[:2]
    emb = _sam_embeddings.get(image, cache)
    decoder: Any = cache.get("sam2.1-tiny", loader=_sam_loader("prompt_encoder_mask_decoder.onnx"), key="decoder")
    sx, sy = SAM_SIZE / w, SAM_SIZE / h
    pts = [(x * sx, y * sy, lab) for x, y, lab in points]
    if not pts:  # the decoder needs at least one point: a "padding" point is ignored by SAM
        pts = [(0.0, 0.0, -1)]
    feed: dict[str, npt.NDArray[Any]] = {
        "input_points": np.array([[[[p[0], p[1]] for p in pts]]], np.float32),
        "input_labels": np.array([[[p[2] for p in pts]]], np.int64),
        "input_boxes": (
            np.array([[[box[0] * sx, box[1] * sy, box[2] * sx, box[3] * sy]]], np.float32) if box else np.zeros((1, 0, 4), np.float32)
        ),
    }
    for name in ("image_embeddings.0", "image_embeddings.1", "image_embeddings.2"):
        feed[name] = emb[name]
    iou, masks, _obj = decoder.run(["iou_scores", "pred_masks", "object_score_logits"], feed)
    scores = iou[0, 0]
    # One click is ambiguous (part vs whole): pick the best-scoring of the 3 proposals.
    best = int(np.argmax(scores))
    logits = masks[0, 0, best].astype(np.float32)
    up = cv2.resize(logits, (w, h), interpolation=cv2.INTER_LINEAR)
    return _sigmoid(up * 4.0), float(scores[best])

"""Faces (docs/SELF_HOSTED_AI.md 2.8): detection with YuNet (MIT, cv2.FaceDetectorYN) and Face Retouch.

face-retouch: skin smoothing by frequency separation (smooth the low frequencies, keep part of the
texture), brighter eyes and whiter teeth from YuNet's 5 landmarks. fast = skin colour over the whole
image (no face detector, smoothing only); best = per detected face, with eyes and teeth.
Face *restoration* models (CodeFormer) are non-commercial and not used.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core.mask import feather
from dsai.core.model_cache import default_cache
from dsai.core.registry import ModelEntry
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines._params import num

Face = tuple[float, float, float, float, npt.NDArray[np.float32]]  # x, y, w, h, landmarks (5, 2)
DETECT_SIDE = 1280


def _path_loader(model: ModelEntry, root: Any) -> str:
    return str(model.files_for("server")[0].local_path(root))


def detect_faces(rgb: Image, min_score: float = 0.75) -> list[Face]:
    """Faces with landmarks (right eye, left eye, nose, right and left mouth corner); [] without the model."""
    cache = default_cache()
    if not cache.available("yunet-face"):
        return []
    path: str = cache.get("yunet-face", loader=_path_loader)
    h, w = rgb.shape[:2]
    s = min(1.0, DETECT_SIDE / max(h, w))
    small = cv2.resize(rgb[..., :3], (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA) if s < 1 else rgb[..., :3]
    det = cv2.FaceDetectorYN.create(path, "", (small.shape[1], small.shape[0]), min_score, 0.3, 5000)
    _, found = det.detect(np.ascontiguousarray(small[..., ::-1]))
    faces: list[Face] = []
    for f in [] if found is None else found:
        x, y, fw, fh = (float(v) / s for v in f[:4])
        lm = (np.asarray(f[4:14], np.float32).reshape(5, 2) / s).astype(np.float32)
        faces.append((x, y, fw, fh, lm))
    return faces


def skin_mask(rgb: Image) -> Mask:
    ycc = cv2.cvtColor(rgb, cv2.COLOR_RGB2YCrCb)
    m = ((ycc[..., 1] >= 135) & (ycc[..., 1] <= 180) & (ycc[..., 2] >= 85) & (ycc[..., 2] <= 135)).astype(np.float32)
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    return feather(m, max(1.5, min(rgb.shape[:2]) / 300))


def smooth_skin(rgb: Image, strength: float, size: float) -> Image:
    d = int(np.clip(size / 40, 5, 25))
    low = cv2.bilateralFilter(rgb, d, 30 + 40 * strength, d * 2)
    f = rgb.astype(np.float32)
    texture = f - cv2.GaussianBlur(f, (0, 0), max(1.0, size / 250))
    return np.clip(low.astype(np.float32) + texture * (0.45 - 0.25 * strength), 0, 255).astype(np.uint8)


def _ellipse(shape: tuple[int, int], center: tuple[float, float], axes: tuple[float, float], angle: float = 0.0) -> Mask:
    m = np.zeros(shape, np.float32)
    cv2.ellipse(m, (int(center[0]), int(center[1])), (max(1, int(axes[0])), max(1, int(axes[1]))), angle, 0, 360, 1.0, -1, cv2.LINE_AA)
    return m


def run_retouch(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    smooth = num(params, "smooth", 0.5, 0.0, 1.0)
    eyes = num(params, "eyes", 0.3, 0.0, 1.0)
    teeth = num(params, "teeth", 0.3, 0.0, 1.0)
    rgb = np.ascontiguousarray(image[..., :3])
    h, w = rgb.shape[:2]
    ctx.step(0.1, "Finding faces")
    faces = detect_faces(rgb) if tier == Tier.BEST else []
    if tier == Tier.BEST and not faces:
        raise ValueError("No face found. Try the Fast tier, which smooths all skin.")
    selection = mask if mask is not None and np.any(mask >= 0.5) else None
    skin = skin_mask(rgb)
    if faces:
        region = np.zeros((h, w), np.float32)
        for x, y, fw, fh, _ in faces:
            face_area = _ellipse((h, w), (x + fw / 2, y + fh * 0.55), (fw * 0.62, fh * 0.75))
            np.maximum(region, feather(face_area, max(fw, fh) * 0.05), out=region)
        skin *= region
    if selection is not None:
        skin *= selection
    ctx.step(0.4, "Smoothing skin")
    size = max((f[2] for f in faces), default=min(h, w) / 3)
    out = rgb.astype(np.float32)
    if smooth > 0:
        sm = smooth_skin(rgb, smooth, size).astype(np.float32)
        a = (skin * smooth)[..., None]
        out = out * (1 - a) + sm * a
    ctx.step(0.75, "Eyes and teeth")
    lab = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    touched = np.zeros((h, w), np.float32)  # only these pixels go through the LAB round trip
    for _x, _y, fw, _fh, lm in faces:
        if eyes > 0:
            em = np.maximum(_ellipse((h, w), tuple(lm[0]), (fw * 0.09, fw * 0.05)), _ellipse((h, w), tuple(lm[1]), (fw * 0.09, fw * 0.05)))
            em = feather(em, fw * 0.02)
            if selection is not None:
                em *= selection
            l_chan = lab[..., 0]
            local = cv2.GaussianBlur(l_chan, (0, 0), max(1.0, fw * 0.01))
            lab[..., 0] = l_chan + em * eyes * (12 + 0.6 * (l_chan - local))
            touched = np.maximum(touched, em)
        if teeth > 0:
            (rx, ry), (lx, ly) = lm[3], lm[4]
            mw = float(np.hypot(lx - rx, ly - ry))
            tm = feather(_ellipse((h, w), ((rx + lx) / 2, (ry + ly) / 2), (mw * 0.45, mw * 0.22), float(np.degrees(np.arctan2(ly - ry, lx - rx)))), mw * 0.05)
            if selection is not None:
                tm *= selection
            bright = np.clip((lab[..., 0] - 120) / 60, 0, 1)  # teeth are the bright pixels in the mouth
            k = tm * bright * teeth
            lab[..., 2] = lab[..., 2] - k * np.clip(lab[..., 2] - 128, 0, None) * 0.7  # less yellow
            lab[..., 0] = lab[..., 0] + k * 10
            touched = np.maximum(touched, k)
    if touched.any():
        edited = cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB).astype(np.float32)
        t = np.clip(touched * 4, 0, 1)[..., None]
        out = out * (1 - t) + edited * t
    res = np.clip(out + 0.5, 0, 255).astype(np.uint8)
    if image.ndim == 3 and image.shape[2] == 4:
        res = np.dstack([res, image[..., 3]])
    ctx.step(1.0, "Done")
    return PipelineResult(image=res, meta={"tier": tier.value, "faces": len(faces)})


register(PipelineSpec(task="face-retouch", title="Face Retouch", run=run_retouch, tiers=(Tier.FAST, Tier.BEST), models={Tier.BEST: ("yunet-face",)}))

"""Offline portrait compositing with the existing YuNet detector and OpenCV."""
from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np

from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines._params import num
from dsai.pipelines.faces import Face, detect_faces


def _one_face(image: Image, role: str) -> Face:
    faces = detect_faces(image)
    if len(faces) != 1:
        raise ValueError(f"The {role} image must contain exactly one clear, front-facing face.")
    face = faces[0]
    h, w = image.shape[:2]
    points = face[4]
    if min(face[2:4]) < 32 or not np.isfinite(points).all() or (
        (points < 0).any() or (points[:, 0] >= w).any() or (points[:, 1] >= h).any()
    ):
        raise ValueError(f"The face in the {role} image is too small or clipped. Try a closer portrait.")
    return face


def _align(source: Face, target: Face) -> np.ndarray:
    """Constrained least-squares similarity transform, using all five landmarks."""
    p, q = source[4].astype(np.float64), target[4].astype(np.float64)
    x, y = p.T
    u, v = q.T
    ones = np.ones_like(x)
    zeros = np.zeros_like(x)
    system = np.concatenate(
        [np.column_stack((x, -y, ones, zeros)), np.column_stack((y, x, zeros, ones))]
    )
    coeff, _, rank, _ = np.linalg.lstsq(system, np.concatenate((u, v)), rcond=None)
    a, b, tx, ty = coeff
    transform = np.asarray([[a, -b, tx], [b, a, ty]])
    error = float(np.linalg.norm(p @ transform[:, :2].T + transform[:, 2] - q, axis=1).mean())
    if rank < 4 or not 0.05 < np.hypot(a, b) < 20 or error > target[2] * 0.12:
        raise ValueError("The faces are too different in angle or size. Use similar front-facing portraits.")
    return transform


def _face_alpha(source: Face, transform: np.ndarray, height: int, width: int) -> Mask:
    x, y, w, h, _ = source
    inverse = cv2.invertAffineTransform(transform)
    xx = np.arange(width, dtype=np.float32)[None, :]
    yy = np.arange(height, dtype=np.float32)[:, None]
    u = inverse[0, 0] * xx + inverse[0, 1] * yy + inverse[0, 2]
    v = inverse[1, 0] * xx + inverse[1, 1] * yy + inverse[1, 2]
    dist = np.sqrt(((u - (x + 0.50 * w)) / (w * 0.45)) ** 2 + ((v - (y + 0.54 * h)) / (h * 0.47)) ** 2)
    # Linear (not squared) distance, feathered over the outer 40% of the face radius: a wide, soft
    # falloff so the seam disappears into the skin instead of leaving a visible pasted-on edge.
    alpha = np.clip((1.0 - dist) / 0.40, 0, 1)
    return (alpha * alpha * (3 - 2 * alpha)).astype(np.float32)


def _match_color(warped_rgb: np.ndarray, target_rgb: np.ndarray, hard: np.ndarray, strength: float) -> np.ndarray:
    """Reinhard-style mean/variance transfer in LAB: the donor face picks up the target's skin tone
    *and* contrast/lighting, instead of only a flat brightness shift (which still looks pasted-on
    around the jaw and forehead when the two photos were lit differently)."""
    warped_lab = cv2.cvtColor(np.clip(warped_rgb, 0, 255).astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    target_lab = cv2.cvtColor(np.clip(target_rgb, 0, 255).astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    w_mean = warped_lab[hard].mean(0)
    w_std = warped_lab[hard].std(0) + 1e-3
    t_mean = target_lab[hard].mean(0)
    t_std = target_lab[hard].std(0) + 1e-3
    # Limit how much contrast can change, so a noisy/small target sample can't blow it out.
    ratio = np.clip(t_std / w_std, 0.7, 1.4)
    transferred = (warped_lab - w_mean) * ratio + t_mean
    transferred = warped_lab + np.clip(transferred - warped_lab, -40, 40)
    out_lab = np.clip(warped_lab * (1 - strength) + transferred * strength, 0, 255).astype(np.uint8)
    return cv2.cvtColor(out_lab, cv2.COLOR_LAB2RGB).astype(np.float32)


def run_face_swap(
    image: Image, _mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext
) -> PipelineResult:
    if params.get("permissionConfirmed") is not True:
        raise ValueError("Confirm you have permission from everyone pictured before swapping faces.")
    if ctx.reference is None:
        raise ValueError("Choose a source portrait first.")
    source = ctx.reference
    ctx.step(0.10, "Finding one face in each portrait")
    donor = _one_face(source, "source")
    target = _one_face(image, "target")
    ctx.step(0.45, "Aligning the faces")
    transform = _align(donor, target)
    dx, dy, dw, dh, _ = donor
    corners = np.asarray([[dx, dy], [dx + dw, dy], [dx, dy + dh], [dx + dw, dy + dh]])
    corners = corners @ transform[:, :2].T + transform[:, 2]
    height, width = image.shape[:2]
    x0 = max(0, int(np.floor(corners[:, 0].min())))
    y0 = max(0, int(np.floor(corners[:, 1].min())))
    x1 = min(width, int(np.ceil(corners[:, 0].max())) + 1)
    y1 = min(height, int(np.ceil(corners[:, 1].max())) + 1)
    if x1 <= x0 or y1 <= y0:
        raise ValueError("Aligned face falls outside the target image.")
    transform[:, 2] -= [x0, y0]
    size = (x1 - x0, y1 - y0)
    warped = cv2.warpAffine(source, transform, size, flags=cv2.INTER_LINEAR)
    # The warped coverage prevents black borders and respects transparent source pixels.
    coverage = cv2.warpAffine(
        source[..., 3] if source.shape[2] == 4 else np.full(source.shape[:2], 255, np.uint8),
        transform,
        size,
        flags=cv2.INTER_LINEAR,
    ).astype(np.float32) / 255.0
    alpha = _face_alpha(donor, transform, size[1], size[0]) * coverage
    hard = alpha >= 0.95
    if int(hard.sum()) < 16:
        raise ValueError("The source face is too transparent or clipped.")
    out = image.copy()
    patch = out[y0:y1, x0:x1, :3]
    warped_rgb = warped[..., :3].astype(np.float32)
    patch_float = patch.astype(np.float32)
    ctx.step(0.75, "Matching colour and blending the portrait")
    match = num(params, "harmonize", 0.55, 0.0, 1.0)
    if match:
        warped_rgb = _match_color(warped_rgb, patch_float, hard, match)
    weight = alpha[..., None]
    patch[:] = np.rint(patch_float * (1 - weight) + warped_rgb * weight).astype(np.uint8)
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, meta={"tier": tier.value, "edited": True})


register(PipelineSpec(
    task="face-swap", title="Face Swap", run=run_face_swap, tiers=(Tier.BEST,),
    needs_reference=True, models={Tier.BEST: ("yunet-face",)},
))

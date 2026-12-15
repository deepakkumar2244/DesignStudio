"""Color utilities: LAB conversion, Reinhard transfer, histogram matching, white balance, temperature."""

from __future__ import annotations

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core.types import Image, Mask

FloatImage = npt.NDArray[np.float32]


def rgb_to_lab(image: Image) -> FloatImage:
    """uint8 RGB -> float32 LAB (L 0..100, a/b about -128..127)."""
    return cv2.cvtColor(image[..., :3].astype(np.float32) / 255.0, cv2.COLOR_RGB2LAB)


def lab_to_rgb(lab: FloatImage) -> Image:
    rgb = cv2.cvtColor(lab.astype(np.float32), cv2.COLOR_LAB2RGB)
    return np.clip(np.rint(rgb * 255.0), 0, 255).astype(np.uint8)


def _keep_alpha(original: Image, rgb: Image) -> Image:
    if original.ndim == 3 and original.shape[2] == 4:
        return np.dstack([rgb, original[..., 3]])
    return rgb


def _stats(lab: FloatImage, mask: Mask | None) -> tuple[npt.NDArray[np.float32], npt.NDArray[np.float32]]:
    pixels = lab.reshape(-1, 3) if mask is None else lab[mask >= 0.5]
    if len(pixels) == 0:
        pixels = lab.reshape(-1, 3)
    return pixels.mean(axis=0).astype(np.float32), (pixels.std(axis=0) + 1e-6).astype(np.float32)


def reinhard_transfer(source: Image, reference: Image, source_mask: Mask | None = None, reference_mask: Mask | None = None, strength: float = 1.0) -> Image:
    """Match `source`'s LAB mean/std to `reference` (Reinhard et al. 2001). Masks pick the pixels used for stats.

    Used to harmonize a pasted object with the background ring around it.
    """
    if strength <= 0:
        return source.copy()
    src_lab = rgb_to_lab(source)
    ref_lab = rgb_to_lab(reference)
    s_mean, s_std = _stats(src_lab, source_mask)
    r_mean, r_std = _stats(ref_lab, reference_mask)
    out = (src_lab - s_mean) * (r_std / s_std) + r_mean
    out = src_lab + (out - src_lab) * float(np.clip(strength, 0.0, 1.0))
    out[..., 0] = np.clip(out[..., 0], 0, 100)
    return _keep_alpha(source, lab_to_rgb(out))


def match_histograms(source: Image, reference: Image) -> Image:
    """Per-channel CDF matching (for new areas made by expand/outpaint so they match the original)."""
    out = np.empty_like(source[..., :3])
    for c in range(3):
        s = source[..., c].ravel()
        r = reference[..., c].ravel()
        s_values, s_idx, s_counts = np.unique(s, return_inverse=True, return_counts=True)
        r_values, r_counts = np.unique(r, return_counts=True)
        s_cdf = np.cumsum(s_counts).astype(np.float64) / s.size
        r_cdf = np.cumsum(r_counts).astype(np.float64) / r.size
        mapped = np.interp(s_cdf, r_cdf, r_values)
        out[..., c] = np.clip(np.rint(mapped[s_idx]), 0, 255).astype(np.uint8).reshape(source.shape[:2])
    return _keep_alpha(source, out)


def gray_world(image: Image) -> Image:
    """Simple white balance: scale channels so their means are equal."""
    rgb = image[..., :3].astype(np.float32)
    means = rgb.reshape(-1, 3).mean(axis=0) + 1e-6
    out = rgb * (means.mean() / means)
    return _keep_alpha(image, np.clip(np.rint(out), 0, 255).astype(np.uint8))


def warmth(image: Image, mask: Mask | None = None) -> float:
    """Rough color temperature cue: mean LAB b* (yellow +, blue -) over the mask."""
    lab = rgb_to_lab(image)
    pixels = lab.reshape(-1, 3) if mask is None else lab[mask >= 0.5]
    if len(pixels) == 0:
        return 0.0
    return float(pixels[:, 2].mean())


def match_luminance(source: Image, reference: Image, source_mask: Mask | None = None, reference_mask: Mask | None = None) -> Image:
    """Match only L mean/std (brightness and contrast), keeping the object's own colors."""
    src_lab = rgb_to_lab(source)
    ref_lab = rgb_to_lab(reference)
    s_mean, s_std = _stats(src_lab, source_mask)
    r_mean, r_std = _stats(ref_lab, reference_mask)
    src_lab[..., 0] = np.clip((src_lab[..., 0] - s_mean[0]) * (r_std[0] / s_std[0]) + r_mean[0], 0, 100)
    return _keep_alpha(source, lab_to_rgb(src_lab))

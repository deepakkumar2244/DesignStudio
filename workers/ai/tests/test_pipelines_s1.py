"""Batch S1 pipelines: background remover, object eraser, select tools (synthetic images)."""

from __future__ import annotations

import cv2
import numpy as np
import pytest

from dsai import pipelines
from dsai.core.matting import estimate_foreground, grabcut_mask, parse_hex_color, refine_alpha
from dsai.core.model_cache import default_cache
from dsai.core.types import RunContext, Tier


def scene() -> tuple[np.ndarray, np.ndarray]:
    """Grey gradient with a red disc in the middle, and a mask slightly larger than the disc."""
    img = np.zeros((300, 400, 3), np.uint8)
    img[:] = np.linspace(60, 200, 400, dtype=np.uint8)[None, :, None]
    cv2.circle(img, (200, 150), 60, (230, 60, 40), -1)
    mask = np.zeros((300, 400), np.float32)
    cv2.circle(mask, (200, 150), 66, 1.0, -1)
    return img, mask


def has_model(model_id: str) -> bool:
    return default_cache().available(model_id)


CTX = RunContext()


def test_registered_with_tiers() -> None:
    assert pipelines.get("bg-remove").tiers == (Tier.FAST, Tier.BEST)
    assert pipelines.get("object-erase").needs_mask
    assert pipelines.get("select-click").models[Tier.BEST] == ("sam2.1-tiny",)
    assert pipelines.get("refine-edge").models.get(Tier.FAST, ()) == ()


def test_grabcut_finds_the_disc() -> None:
    img, _ = scene()
    m = grabcut_mask(img)
    assert m.shape == (300, 400)
    assert m[150, 200] > 0.9 and m[10, 10] < 0.1 and m[290, 390] < 0.1


def test_refine_alpha_keeps_sure_areas() -> None:
    img, mask = scene()
    a = refine_alpha(img, mask)
    assert a[150, 200] == 1.0 and a[5, 5] == 0.0
    assert a.dtype == np.float32 and 0.0 <= a.min() and a.max() <= 1.0


def test_estimate_foreground_removes_background_colour() -> None:
    # Red subject over blue; a 50 % edge pixel looks purple. The estimate must be redder than the pixel.
    fg, bg = np.array([220, 30, 30], np.float32), np.array([30, 30, 220], np.float32)
    alpha = np.zeros((64, 64), np.float32)
    alpha[:, :28] = 1.0
    alpha[:, 28:36] = np.linspace(1, 0, 8, dtype=np.float32)[None, :]
    img = (alpha[..., None] * fg + (1 - alpha[..., None]) * bg).astype(np.uint8)
    est = estimate_foreground(img, alpha)
    assert (est[:, :28] == img[:, :28]).all()  # solid subject unchanged
    col = 32
    e, p = est[32, col].astype(int), img[32, col].astype(int)
    assert e[0] - e[2] > p[0] - p[2] + 50


def test_bg_remove_fast_transparent() -> None:
    img, _ = scene()
    r = pipelines.get("bg-remove").run(img, None, {}, Tier.FAST, CTX)
    assert r.image.shape == (300, 400, 4)
    assert r.image[150, 200, 3] == 255 and r.image[10, 10, 3] == 0
    assert r.mask is not None and r.mask.shape == (300, 400)


def test_bg_remove_colour_background_and_hint_box() -> None:
    img, mask = scene()
    r = pipelines.get("bg-remove").run(img, mask, {"background": "#00ff00", "cleanEdges": False}, Tier.FAST, CTX)
    assert r.image.shape == (300, 400, 3)
    assert tuple(r.image[5, 5]) == (0, 255, 0)
    assert tuple(r.image[150, 200]) == tuple(img[150, 200])


@pytest.mark.parametrize("params", [{"background": "nope"}, {"edgeSoftness": "x"}, {"cleanEdges": 1}])
def test_bg_remove_rejects_bad_params(params: dict[str, object]) -> None:
    img, _ = scene()
    with pytest.raises(ValueError):
        pipelines.get("bg-remove").run(img, None, params, Tier.FAST, CTX)


def test_parse_hex_color() -> None:
    assert parse_hex_color("#fff") == (255, 255, 255)
    assert parse_hex_color("102030") == (16, 32, 48)


def test_erase_fast_fills_and_keeps_outside() -> None:
    img, mask = scene()
    r = pipelines.get("object-erase").run(img, mask, {}, Tier.FAST, CTX)
    out = r.image
    assert out.shape == img.shape
    grown = cv2.dilate((mask > 0.5).astype(np.uint8), np.ones((41, 41), np.uint8)) > 0
    assert (out[~grown] == img[~grown]).all()  # far from the mask: byte-identical
    # The red disc is gone: the centre now looks like the grey around it.
    c = out[150, 200].astype(int)
    assert abs(c[0] - c[2]) < 40 and c[0] < 200


def test_erase_small_spot_uses_telea() -> None:
    img, _ = scene()
    spot = np.zeros((300, 400), np.float32)
    spot[20:24, 20:24] = 1.0
    r = pipelines.get("object-erase").run(img, spot, {"spread": 0}, Tier.FAST, CTX)
    assert r.image.shape == img.shape


def test_erase_needs_a_mask() -> None:
    img, _ = scene()
    with pytest.raises(ValueError):
        pipelines.get("object-erase").run(img, None, {}, Tier.FAST, CTX)


def test_erase_keeps_alpha_channel() -> None:
    img, mask = scene()
    rgba = np.dstack([img, np.full(img.shape[:2], 200, np.uint8)])
    r = pipelines.get("object-erase").run(rgba, mask, {}, Tier.FAST, CTX)
    assert r.image.shape == (300, 400, 4) and (r.image[..., 3] == 200).all()


def test_refine_edge_returns_mask_image() -> None:
    img, mask = scene()
    r = pipelines.get("refine-edge").run(img, mask, {}, Tier.FAST, CTX)
    assert r.image.shape == (300, 400, 3)
    assert r.image[150, 200, 0] == 255 and r.image[5, 5, 0] == 0
    r2 = pipelines.get("refine-edge").run(img, mask, {"radius": 8}, Tier.FAST, CTX)
    assert r2.image[150, 200, 0] == 255


@pytest.mark.parametrize(
    "params",
    [{}, {"points": [[1, 2]]}, {"points": [[1, 2, 5]]}, {"points": [[1, 2, 0]]}, {"points": "x"}, {"box": [1, 2, 3]}],
)
def test_click_select_validates_points(params: dict[str, object]) -> None:
    img, _ = scene()
    with pytest.raises(ValueError):
        pipelines.get("select-click").run(img, None, params, Tier.BEST, CTX)


# --- With the real models (skipped until `python scripts/download_models.py <id>` has run) ---------


@pytest.mark.skipif(not has_model("lama"), reason="LaMa not downloaded")
def test_erase_best_with_lama() -> None:
    img, mask = scene()
    out = pipelines.get("object-erase").run(img, mask, {}, Tier.BEST, CTX).image
    c = out[150, 200].astype(int)
    assert abs(c[0] - c[2]) < 40


@pytest.mark.skipif(not has_model("u2netp"), reason="U2-Netp not downloaded")
def test_select_subject_fast_with_u2netp() -> None:
    img, _ = scene()
    out = pipelines.get("select-subject").run(img, None, {}, Tier.FAST, CTX).image
    assert out[150, 200, 0] > 200 and out[5, 5, 0] < 50


@pytest.mark.skipif(not has_model("sam2.1-tiny"), reason="SAM 2.1 tiny not downloaded")
def test_click_select_with_sam() -> None:
    img, _ = scene()
    r = pipelines.get("select-click").run(img, None, {"points": [[200, 150, 1]]}, Tier.BEST, CTX)
    assert r.image[150, 200, 0] > 200 and r.image[5, 5, 0] < 50
    assert 0.0 <= r.meta["score"] <= 1.0

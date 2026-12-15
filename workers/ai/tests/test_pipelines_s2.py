"""Batch S2 pipelines: expand, object swap, colour swap, background studio, product photo."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import pytest

from dsai import pipelines
from dsai.core import imageio
from dsai.core.backgrounds import GENERATORS
from dsai.core.model_cache import default_cache
from dsai.core.types import RunContext, Tier
from dsai.jobs import JobError, JobStore, create_job
from dsai.pipelines.expand import target_size


def scene() -> tuple[np.ndarray, np.ndarray]:
    img = np.zeros((200, 300, 3), np.uint8)
    img[:] = np.linspace(90, 210, 200, dtype=np.uint8)[:, None, None]
    img[150:] = (60, 120, 60)
    cv2.rectangle(img, (130, 90), (170, 160), (200, 40, 40), -1)
    mask = np.zeros((200, 300), np.float32)
    cv2.rectangle(mask, (125, 85), (175, 165), 1.0, -1)
    return img, mask


def ball() -> np.ndarray:
    ref = np.zeros((100, 60, 4), np.uint8)
    cv2.circle(ref, (30, 50), 28, (30, 60, 220, 255), -1)
    return ref


CTX = RunContext()


@pytest.mark.parametrize(
    ("ratio", "grow", "expected"),
    [("16:9", 0.0, (356, 200)), ("1:1", 0.0, (300, 300)), ("keep", 0.5, (450, 300)), ("9:16", 0.0, (300, 533))],
)
def test_target_size(ratio: str, grow: float, expected: tuple[int, int]) -> None:
    assert target_size(300, 200, ratio, grow) == expected


def test_expand_fast_keeps_original_pixels() -> None:
    img, _ = scene()
    r = pipelines.get("expand").run(img, None, {"ratio": "16:9"}, Tier.FAST, CTX)
    left, top = r.meta["offset"]
    assert r.image.shape == (200, 356, 3) and (left, top) == (28, 0) and r.meta["scale"] == 1
    assert (r.image[top : top + 200, left : left + 300] == img).all()


def test_expand_anchor_and_alpha() -> None:
    img, _ = scene()
    rgba = np.dstack([img, np.full((200, 300), 128, np.uint8)])
    r = pipelines.get("expand").run(rgba, None, {"ratio": "keep", "grow": 0.2, "anchor": "top"}, Tier.FAST, CTX)
    assert r.image.shape == (240, 360, 4)
    assert r.meta["offset"] == [30, 0]
    assert (r.image[:200, 30:330, 3] == 128).all() and (r.image[220, 0, 3] == 255)


def test_expand_rejects_same_shape_and_bad_ratio() -> None:
    img, _ = scene()
    with pytest.raises(ValueError):
        pipelines.get("expand").run(img, None, {"ratio": "3:2"}, Tier.FAST, CTX)
    with pytest.raises(ValueError):
        pipelines.get("expand").run(img, None, {"ratio": "7:1"}, Tier.FAST, CTX)


def test_object_swap_places_replacement() -> None:
    img, mask = scene()
    r = pipelines.get("object-swap").run(img, mask, {"shadow": "contact"}, Tier.FAST, RunContext(reference=ball()))
    out = r.image
    assert out.shape == img.shape
    x, y, w, h = r.meta["box"]
    cx, cy = x + w // 2, y + h // 2
    assert out[cy, cx, 2] > 150 and out[cy, cx, 0] < 120  # blue ball where the red box was
    assert (out[:20, :40] == img[:20, :40]).all()  # far away: unchanged
    assert y + h == 166  # stands on the old object's base


def test_object_swap_needs_reference_and_mask() -> None:
    img, mask = scene()
    with pytest.raises(ValueError):
        pipelines.get("object-swap").run(img, mask, {}, Tier.FAST, CTX)
    with pytest.raises(ValueError):
        pipelines.get("object-swap").run(img, None, {}, Tier.FAST, RunContext(reference=ball()))


def test_color_swap_recolours_inside_only() -> None:
    img, mask = scene()
    out = pipelines.get("color-swap").run(img, mask, {"color": "#22c55e"}, Tier.FAST, CTX).image
    g = out[120, 150].astype(int)
    assert g[1] > g[0] and g[1] > g[2]  # the red box is green now
    assert (out[5, 5] == img[5, 5]).all()


@pytest.mark.parametrize("style", [*GENERATORS, "blur"])
def test_bg_studio_styles(style: str) -> None:
    img, _ = scene()
    rgba = np.zeros((200, 300, 4), np.uint8)
    rgba[..., :3] = img
    rgba[90:161, 130:171, 3] = 255  # already cut out: its alpha is used, no segmentation
    out = pipelines.get("bg-studio").run(rgba, None, {"style": style, "reflection": True}, Tier.FAST, CTX).image
    assert out.shape == (200, 300, 3)
    assert tuple(out[120, 150]) == tuple(img[120, 150]) or abs(int(out[120, 150, 0]) - 200) < 60


def test_bg_studio_rejects_unknown_style() -> None:
    img, _ = scene()
    with pytest.raises(ValueError):
        pipelines.get("bg-studio").run(img, None, {"style": "neon"}, Tier.FAST, CTX)


def test_backgrounds_are_deterministic() -> None:
    for name, gen in GENERATORS.items():
        a = gen(40, 60, (10, 20, 30), (200, 210, 220), 3)
        assert a.shape == (40, 60, 3) and a.dtype == np.float32, name
        assert np.array_equal(a, gen(40, 60, (10, 20, 30), (200, 210, 220), 3)), name


def test_product_photo_square_with_placement_meta() -> None:
    img, _ = scene()
    rgba = np.zeros((200, 300, 4), np.uint8)
    rgba[..., :3] = img
    rgba[90:161, 130:171, 3] = 255
    r = pipelines.get("product-photo").run(rgba, None, {"size": 600, "padding": 0.1}, Tier.FAST, CTX)
    assert r.image.shape == (600, 600, 3)
    assert tuple(r.image[5, 5]) == (255, 255, 255)
    k = r.meta["scale"]
    ox, oy = r.meta["offset"]
    # The product's box in the source maps to the centred box in the result.
    x0, y0 = ox + 130 * k, oy + 90 * k
    assert abs(x0 + 41 * k / 2 - 300) < 3 and abs(y0 + 71 * k / 2 - 300) < 3
    assert abs(71 * k - 480) < 3  # height fills 80 % (10 % padding top and bottom)


def test_product_photo_transparent_and_ratio() -> None:
    img, _ = scene()
    rgba = np.dstack([img, np.zeros((200, 300), np.uint8)])
    rgba[90:161, 130:171, 3] = 255
    r = pipelines.get("product-photo").run(rgba, None, {"size": 500, "ratio": "4:5", "backdrop": "transparent"}, Tier.FAST, CTX)
    assert r.image.shape == (625, 500, 4) and r.image[0, 0, 3] == 0


def test_create_job_requires_reference(tmp_path: Path) -> None:
    img, mask = scene()
    store = JobStore(tmp_path)
    with pytest.raises(JobError):
        create_job(store, "object-swap", "fast", imageio.encode_png(img), imageio.encode_mask_png(mask))
    state = create_job(store, "object-swap", "fast", imageio.encode_png(img), imageio.encode_mask_png(mask), reference=imageio.encode_png(ball()))
    assert (store.dir(state.id) / "reference.png").exists()


@pytest.mark.skipif(not default_cache().available("lama"), reason="LaMa not downloaded")
def test_expand_best_with_lama() -> None:
    img, _ = scene()
    r = pipelines.get("expand").run(img, None, {"ratio": "1:1"}, Tier.BEST, CTX)
    assert r.image.shape == (300, 300, 3)
    assert (r.image[50:250] == img[:, :300]).all()

from __future__ import annotations

import cv2
import numpy as np
import pytest

from dsai.core import blend, color, mask, shadow, tiling


# ---------- tiling ----------
@pytest.mark.parametrize(("length", "tile", "overlap"), [(10, 16, 4), (100, 32, 8), (513, 512, 32), (1000, 256, 64)])
def test_tile_starts_cover_everything(length: int, tile: int, overlap: int) -> None:
    starts = tiling.tile_starts(length, tile, overlap)
    covered = np.zeros(length, bool)
    for s in starts:
        covered[s : s + tile] = True
    assert covered.all()
    assert starts[0] == 0 and starts[-1] + min(tile, length) == length


def test_tiled_identity_is_exact(gradient_image: np.ndarray) -> None:
    out = tiling.process_tiled(gradient_image, lambda t: t, tile=24, overlap=6)
    assert np.allclose(out, gradient_image, atol=1e-3)


def test_tiled_upscale_has_no_seams(gradient_image: np.ndarray) -> None:
    def up(t: np.ndarray) -> np.ndarray:
        return np.repeat(np.repeat(t, 2, axis=0), 2, axis=1)

    out = tiling.process_tiled(gradient_image, up, tile=32, overlap=8, scale=2)
    assert out.shape == (128, 192, 3)
    assert np.allclose(out, up(gradient_image), atol=1e-3)


def test_tile_fn_with_wrong_size_raises(gradient_image: np.ndarray) -> None:
    with pytest.raises(ValueError):
        tiling.process_tiled(gradient_image, lambda t: t[:-1], tile=32, overlap=8)


# ---------- mask ----------
def test_to_mask_from_uint8_bool_and_rgba() -> None:
    assert mask.to_mask(np.array([[0, 255]], np.uint8)).tolist() == [[0.0, 1.0]]
    assert mask.to_mask(np.array([[True, False]])).tolist() == [[1.0, 0.0]]
    rgba = np.zeros((1, 2, 4), np.uint8)
    rgba[0, 1, 3] = 255
    assert mask.to_mask(rgba).tolist() == [[0.0, 1.0]]


def test_grow_and_shrink(square_mask: np.ndarray) -> None:
    area = square_mask.sum()
    assert mask.grow(square_mask, 3).sum() > area
    assert mask.grow(square_mask, -3).sum() < area
    assert mask.bbox(mask.grow(square_mask, -3)) == (33, 23, 24, 18)


def test_feather_softens_edges_only(square_mask: np.ndarray) -> None:
    soft = mask.feather(square_mask, 6)
    assert soft[32, 45] == pytest.approx(1.0, abs=1e-3)  # centre stays solid
    assert soft[0, 0] == pytest.approx(0.0, abs=1e-6)
    assert 0.2 < soft[32, 30] < 0.8  # edge is soft


def test_invert_and_bbox(square_mask: np.ndarray) -> None:
    assert mask.bbox(square_mask) == (30, 20, 30, 24)
    assert mask.bbox(np.zeros((4, 4), np.float32)) is None
    assert mask.invert(square_mask).sum() == square_mask.size - square_mask.sum()


def test_padded_box_is_clamped(square_mask: np.ndarray) -> None:
    x, y, w, h = mask.padded_box(square_mask, pad=0.5, min_pad=4) or (0, 0, 0, 0)
    assert x >= 0 and y >= 0 and x + w <= 96 and y + h <= 64
    assert x < 30 and y < 20 and x + w > 60 and y + h > 44


def test_trimap_has_three_zones(square_mask: np.ndarray) -> None:
    tri = mask.trimap(square_mask, inner=3, outer=3)
    assert set(np.unique(tri).tolist()) == {0.0, 0.5, 1.0}
    assert tri[32, 45] == 1.0 and tri[0, 0] == 0.0 and tri[20, 45] == 0.5


def test_guided_refine_snaps_coarse_mask_to_image_edges() -> None:
    img = np.zeros((80, 80, 3), np.uint8)
    img[:, 40:] = 255  # sharp vertical edge at x=40
    coarse = np.zeros((10, 10), np.float32)
    coarse[:, 5:] = 1.0  # 8x smaller, blurry after upscaling
    refined = mask.refine_edges(img, coarse, radius=4, eps=1e-4)
    assert refined.shape == (80, 80)
    assert refined[40, 30] < 0.1 and refined[40, 50] > 0.9


def test_fill_polygon() -> None:
    m = mask.fill_polygon((50, 50), [(10, 10), (40, 10), (40, 40), (10, 40)])
    assert m[25, 25] == 1.0 and m[5, 5] == 0.0


# ---------- color ----------
def test_lab_roundtrip(gradient_image: np.ndarray) -> None:
    back = color.lab_to_rgb(color.rgb_to_lab(gradient_image))
    assert np.abs(back.astype(int) - gradient_image.astype(int)).max() <= 1


def test_reinhard_matches_reference_statistics(gradient_image: np.ndarray) -> None:
    ref = np.full_like(gradient_image, (200, 120, 40))
    ref = (ref.astype(np.float32) + np.random.default_rng(0).normal(0, 10, ref.shape)).clip(0, 255).astype(np.uint8)
    out = color.reinhard_transfer(gradient_image, ref)
    lab_out, lab_ref = color.rgb_to_lab(out), color.rgb_to_lab(ref)
    assert np.allclose(lab_out.reshape(-1, 3).mean(0), lab_ref.reshape(-1, 3).mean(0), atol=2.0)
    assert color.reinhard_transfer(gradient_image, ref, strength=0.0).tolist() == gradient_image.tolist()


def test_reinhard_keeps_alpha(gradient_image: np.ndarray) -> None:
    rgba = np.dstack([gradient_image, np.full(gradient_image.shape[:2], 77, np.uint8)])
    assert (color.reinhard_transfer(rgba, gradient_image)[..., 3] == 77).all()


def test_histogram_match_moves_distribution(gradient_image: np.ndarray) -> None:
    dark = (gradient_image // 4).astype(np.uint8)
    out = color.match_histograms(dark, gradient_image)
    assert abs(float(out.mean()) - float(gradient_image.mean())) < 3.0


def test_gray_world_neutralizes_cast() -> None:
    img = np.full((8, 8, 3), (180, 120, 60), np.uint8)
    out = color.gray_world(img)
    assert np.ptp(out.reshape(-1, 3).mean(0)) < 2.0


def test_warmth_sign() -> None:
    warm = np.full((4, 4, 3), (230, 180, 60), np.uint8)
    cool = np.full((4, 4, 3), (60, 120, 230), np.uint8)
    assert color.warmth(warm) > 0 > color.warmth(cool)


# ---------- blend ----------
def test_paste_feathered_keeps_pixels_outside_untouched(gradient_image: np.ndarray, square_mask: np.ndarray) -> None:
    patch = np.full_like(gradient_image, 10)
    out = blend.paste_feathered(gradient_image, patch, square_mask, feather_px=4)
    outside = ~blend.dilate_zero(square_mask, 4)
    assert (out[outside] == gradient_image[outside]).all()
    assert (out[32, 45] == 10).all()


def test_laplacian_blend_extremes(gradient_image: np.ndarray) -> None:
    other = np.full_like(gradient_image, 50)
    zeros = np.zeros(gradient_image.shape[:2], np.float32)
    assert np.abs(blend.laplacian_blend(gradient_image, other, zeros).astype(int) - gradient_image).max() <= 1
    assert np.abs(blend.laplacian_blend(gradient_image, other, zeros + 1).astype(int) - other).max() <= 1


def test_laplacian_seam_is_smooth() -> None:
    a = np.zeros((64, 64, 3), np.uint8)
    b = np.full((64, 64, 3), 200, np.uint8)
    m = np.zeros((64, 64), np.float32)
    m[:, 32:] = 1.0
    out = blend.laplacian_blend(a, b, m, levels=4).astype(int)
    row = out[32, :, 0]
    assert row[0] <= 10 and row[-1] >= 190 and np.abs(np.diff(row)).max() < 20


def test_poisson_blend_changes_only_inside(gradient_image: np.ndarray, square_mask: np.ndarray) -> None:
    fg = np.full_like(gradient_image, 220)
    out = blend.poisson_blend(gradient_image, fg, square_mask)
    outside = mask.grow(square_mask, 2) < 0.5
    assert (out[outside] == gradient_image[outside]).all()
    assert out.shape == gradient_image.shape


def test_composite_rgba_over() -> None:
    bg = np.zeros((10, 10, 3), np.uint8)
    layer = np.zeros((4, 4, 4), np.uint8)
    layer[..., 0] = 255
    layer[..., 3] = 128
    out = blend.composite_rgba(bg, layer, 8, 8)  # partially off-canvas
    assert out[9, 9, 0] == 128 and out[7, 7, 0] == 0


# ---------- shadow ----------
def _object_mask() -> np.ndarray:
    m = np.zeros((100, 100), np.float32)
    m[30:70, 40:60] = 1.0
    return m


def test_contact_shadow_sits_at_the_base() -> None:
    s = shadow.contact_shadow(_object_mask(), opacity=0.6)
    assert s.max() <= 0.6 + 1e-6
    assert s[70, 50] > 0.3 and s[10, 50] == 0.0


def test_cast_shadow_points_away_from_light_and_avoids_object() -> None:
    obj = _object_mask()
    from_right = shadow.cast_shadow(obj, light_angle=0.0, length=0.8, blur=2)
    from_left = shadow.cast_shadow(obj, light_angle=180.0, length=0.8, blur=2)
    assert (from_right[obj >= 0.5] == 0).all()
    cols = np.arange(100)
    centroid_r = (from_right.sum(0) * cols).sum() / from_right.sum()
    centroid_l = (from_left.sum(0) * cols).sum() / from_left.sum()
    assert centroid_r < 50 < centroid_l


def test_light_angle_from_gradient() -> None:
    img = np.dstack([np.linspace(0, 255, 64, dtype=np.float32)[None, :].repeat(64, 0)] * 3).astype(np.uint8)
    assert abs(shadow.estimate_light_angle(img) - 0.0) < 5  # brighter on the right
    assert abs(shadow.estimate_light_angle(cv2.flip(img, 1)) - 180.0) < 5


def test_apply_shadow_darkens() -> None:
    img = np.full((4, 4, 3), 200, np.uint8)
    s = np.zeros((4, 4), np.float32)
    s[0, 0] = 0.5
    out = shadow.apply_shadow(img, s)
    assert out[0, 0, 0] == 100 and out[3, 3, 0] == 200

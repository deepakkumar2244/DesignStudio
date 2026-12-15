"""CPU-only regressions for refined cutout, exact selection erasing and larger expansion."""

import numpy as np
import pytest

from dsai.core.types import RunContext, Tier
from dsai.pipelines import bg_remove, erase, expand, faces

def test_small_brush_keeps_whole_subject_in_model_tier(monkeypatch):
    image = np.full((120, 200, 3), 90, np.uint8)
    image[20:100, 12:94] = (220, 30, 40)
    image[20:100, 124:188] = (30, 220, 40)
    prob = np.zeros(image.shape[:2], np.float32)
    prob[20:100, 12:94] = 1
    prob[20:100, 124:188] = 1
    monkeypatch.setattr(bg_remove.nets, "birefnet_mask", lambda *_: prob.copy())
    hint = np.zeros_like(prob)
    hint[55:60, 20:25] = 1
    cut = bg_remove.subject_alpha(image, hint, Tier.BEST, RunContext())
    assert cut[70, 80] == 1 and cut[60, 145] == 0

def test_fast_brush_can_reach_subject_at_the_image_edge():
    image = np.full((160, 210, 3), 90, np.uint8)
    image[45:120, :60] = (225, 35, 45)
    hint = np.zeros(image.shape[:2], np.float32)
    hint[65:70, :4] = 1
    cut = bg_remove.subject_alpha(image, hint, Tier.FAST, RunContext())
    assert cut[69, 4] > 0.9 and cut[82, 50] > 0.9
    assert cut[15, 140] < 0.1

def test_erase_exact_selection_has_no_ghost_and_preserves_outside(monkeypatch):
    rgb = np.full((100, 120, 4), 80, np.uint8)
    rgb[25:60, 30:65, :3] = 230
    selection = np.zeros(rgb.shape[:2], dtype=np.float32)
    selection[25:60, 30:65] = 1
    monkeypatch.setattr(erase, "_classical_fill", lambda image, _: np.full_like(image, 80))
    monkeypatch.setattr(erase, "match_grain", lambda filled, *_: filled)
    output = erase.run(rgb, selection, {"spread": 0}, Tier.FAST, RunContext()).image
    assert np.all(output[selection > 0, :3] == 80)
    assert np.array_equal(output[selection == 0], rgb[selection == 0])
    assert np.array_equal(output[:, :, 3], rgb[:, :, 3])

def test_erase_rejects_a_mask_with_no_context():
    image = np.full((54, 80, 3), 80, np.uint8)
    with pytest.raises(ValueError, match="unselected background"):
        erase.run(image, np.ones(image.shape[:2], np.float32), {}, Tier.FAST, RunContext())

def test_large_expand_preserves_original_and_bounds_the_blur(monkeypatch):
    image = np.full((170, 400, 4), 90, np.uint8)
    image[:, :, 0] = np.arange(400, dtype=np.int32) % 255
    monkeypatch.setattr(expand, "CLASSICAL_WORK_SIDE", 180)
    calls = []
    fill = expand.classical_fill

    def verify(canvas, unknown):
        calls.append(canvas.shape[:2])
        return fill(canvas, unknown)

    monkeypatch.setattr(expand, "classical_fill", verify)
    result = expand.run(image, None, {"ratio": "keep", "grow": 0.5}, Tier.FAST, RunContext())
    x, y = result.meta["offset"]
    assert result.image.shape == (255, 600, 4)
    assert np.array_equal(result.image[y : y + 170, x : x + 400], image)
    assert len(calls) == 1 and max(calls[0]) <= 180
    assert result.image[0, 0, 3] == 255

def test_tiny_image_does_not_throw_in_grabcut():
    image = np.full((2, 3, 3), 90, np.uint8)
    cut = bg_remove.subject_alpha(image, None, Tier.FAST, RunContext())
    assert cut.shape == image.shape[:2]


def test_face_retouch_keeps_every_unselected_pixel(monkeypatch):
    def face(x):
        marks = np.array([[x+17, 30], [x+49, 30], [x+33, 45], [x+21, 65], [x+45, 65]], np.float32)
        return (x, 12, 65, 79, marks)

    monkeypatch.setattr(faces, "detect_faces", lambda _: [face(8), face(98)])
    image = np.full((120, 190, 4), 180, np.uint8)
    selection = np.zeros(image.shape[:2], np.float32)
    selection[:, :85] = 1
    output = faces.run_retouch(image, selection, {"smooth": 0, "eyes": 1, "teeth": 1}, Tier.BEST, RunContext()).image
    assert np.any(output[:, :85, :3] != image[:, :85, :3])
    assert np.array_equal(output[selection == 0], image[selection == 0])
    assert np.array_equal(output[:, :, 3], image[:, :, 3])

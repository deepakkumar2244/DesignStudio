"""Batch S3 pipelines: upscale, restore, sky replace, smart crop, content-aware scale, face retouch, portrait blur."""

from __future__ import annotations

import zipfile
from collections import OrderedDict
from pathlib import Path

import cv2
import numpy as np
import pytest

from dsai import pipelines
from dsai.core import srvgg
from dsai.core.model_cache import default_cache
from dsai.core.types import RunContext, Tier
from dsai.pipelines import faces as faces_mod
from dsai.pipelines.enhance import _remove_seam, best_window, sky_mask

CTX = RunContext()


def has_model(model_id: str) -> bool:
    return default_cache().available(model_id)


def landscape(h: int = 300, w: int = 400, noise: float = 3.0) -> np.ndarray:
    img = np.zeros((h, w, 3), np.float32)
    img[:] = np.linspace(0, 1, h)[:, None, None] * np.array([90, 60, 20]) + np.array([90, 150, 220])
    img[h * 2 // 3 :] = (70, 110, 60)
    cv2.rectangle(img, (w // 6, h // 3), (w // 3, h * 2 // 3), (120, 100, 90), -1)
    img += np.random.default_rng(0).normal(0, noise, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


def pattern(h: int = 96, w: int = 96) -> np.ndarray:
    img = np.zeros((h, w, 3), np.uint8)
    for i in range(0, w, 12):
        cv2.line(img, (i, 0), (i, h), (255, 255, 255), 2)
    for j in range(0, h, 16):
        cv2.line(img, (0, j), (w, j), (40, 120, 255), 1)
    cv2.circle(img, (w // 2, h // 2), w // 4, (255, 80, 40), 3)
    return img


def test_registered_with_tiers() -> None:
    expected = {
        "upscale": (Tier.FAST, Tier.BEST),
        "restore": (Tier.FAST,),
        "sky-replace": (Tier.FAST,),
        "smart-crop": (Tier.FAST, Tier.BEST),
        "content-aware-scale": (Tier.FAST, Tier.BEST),
        "face-retouch": (Tier.FAST, Tier.BEST),
        "portrait-blur": (Tier.FAST, Tier.BEST),
    }
    for task, tiers in expected.items():
        assert pipelines.get(task).tiers == tiers


# --- Upscale ------------------------------------------------------------------------------------------


def test_upscale_fast_size_and_placement() -> None:
    img = np.dstack([pattern(), np.full((96, 96), 200, np.uint8)])
    r = pipelines.get("upscale").run(img, None, {"scale": "4"}, Tier.FAST, CTX)
    assert r.image.shape == (384, 384, 4)
    assert r.meta["offset"] == [0, 0] and r.meta["scale"] == 4
    assert abs(int(r.image[..., 3].mean()) - 200) <= 1


def test_upscale_rejects_huge_results() -> None:
    big = np.zeros((4000, 3000, 3), np.uint8)
    with pytest.raises(ValueError, match="MP"):
        pipelines.get("upscale").run(big, None, {"scale": "4"}, Tier.FAST, CTX)


def test_restricted_unpickler_refuses_code(tmp_path: Path) -> None:
    import pickle

    class Evil:
        def __reduce__(self) -> tuple[object, tuple[str]]:
            return (print, ("pwned",))

    path = tmp_path / "evil.pth"
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("archive/data.pkl", pickle.dumps(OrderedDict(x=Evil())))
    with pytest.raises(pickle.UnpicklingError):
        srvgg.load_state_dict(path)


def test_srvgg_graph_from_random_weights() -> None:
    import onnxruntime as ort

    rng = np.random.default_rng(0)
    sd = {
        "body.0.weight": rng.normal(0, 0.05, (8, 3, 3, 3)).astype(np.float32),
        "body.0.bias": np.zeros(8, np.float32),
        "body.1.weight": np.full(8, 0.1, np.float32),
        "body.2.weight": rng.normal(0, 0.05, (48, 8, 3, 3)).astype(np.float32),
        "body.2.bias": np.zeros(48, np.float32),
    }
    sess = ort.InferenceSession(srvgg.build_onnx(sd), providers=["CPUExecutionProvider"])
    x = rng.random((1, 3, 10, 12), dtype=np.float32)
    y = sess.run(None, {"input": x})[0]
    assert y.shape == (1, 3, 40, 48)


@pytest.mark.skipif(not has_model("realesr-general-x4v3"), reason="Real-ESRGAN not downloaded")
def test_upscale_best_beats_bicubic() -> None:
    hi = cv2.GaussianBlur(pattern(128, 128), (0, 0), 0.8)
    lo = cv2.resize(hi, (32, 32), interpolation=cv2.INTER_AREA)
    r = pipelines.get("upscale").run(lo, None, {"scale": "4"}, Tier.BEST, CTX)
    assert r.image.shape == (128, 128, 3)
    bicubic = cv2.resize(lo, (128, 128), interpolation=cv2.INTER_CUBIC)
    assert cv2.PSNR(r.image, hi) > cv2.PSNR(bicubic, hi)


# --- Restore ------------------------------------------------------------------------------------------


@pytest.mark.parametrize("mode", ["auto", "denoise", "low-light", "sharpen"])
def test_restore_modes_keep_size_and_alpha(mode: str) -> None:
    img = np.dstack([landscape(120, 160), np.full((120, 160), 90, np.uint8)])
    r = pipelines.get("restore").run(img, None, {"mode": mode}, Tier.FAST, CTX)
    assert r.image.shape == img.shape and (r.image[..., 3] == 90).all()


def test_low_light_brightens_dark_image() -> None:
    dark = (landscape(120, 160) * 0.2).astype(np.uint8)
    r = pipelines.get("restore").run(dark, None, {"mode": "low-light", "amount": 0.8}, Tier.FAST, CTX)
    assert r.image.mean() > dark.mean() * 1.8


def test_denoise_reduces_noise() -> None:
    clean = landscape(120, 160, noise=0)
    noisy = landscape(120, 160, noise=12)
    r = pipelines.get("restore").run(noisy, None, {"mode": "denoise", "amount": 0.7}, Tier.FAST, CTX)
    assert cv2.PSNR(r.image, clean) > cv2.PSNR(noisy, clean) + 3


# --- Sky ----------------------------------------------------------------------------------------------


def test_sky_mask_finds_noisy_sky_not_ground() -> None:
    img = landscape()
    m = sky_mask(img)
    assert m[:90].mean() > 0.95
    assert m[110:190, 75:125].mean() < 0.05  # the building
    assert m[210:].mean() < 0.05


def test_sky_replace_changes_only_the_sky() -> None:
    img = landscape()
    r = pipelines.get("sky-replace").run(img, None, {"sky": "sunset", "relight": 0}, Tier.FAST, CTX)
    diff = np.abs(r.image.astype(int) - img.astype(int)).sum(axis=2)
    assert diff[:80].mean() > 30 and diff[230:].mean() < 2
    assert r.mask is not None


def test_sky_replace_without_sky_asks_for_a_mask() -> None:
    img = np.full((100, 100, 3), (60, 110, 50), np.uint8)
    with pytest.raises(ValueError, match="No sky"):
        pipelines.get("sky-replace").run(img, None, {}, Tier.FAST, CTX)
    mask = np.zeros((100, 100), np.float32)
    mask[:40] = 1
    r = pipelines.get("sky-replace").run(img, mask, {"sky": "blue"}, Tier.FAST, CTX)
    assert (r.image[80:] == img[80:]).all() or np.abs(r.image[80:].astype(int) - img[80:].astype(int)).max() < 20


# --- Smart crop / content-aware scale -----------------------------------------------------------------


def test_best_window_finds_the_bright_spot() -> None:
    imp = np.zeros((100, 200), np.float32)
    imp[40:60, 150:170] = 1
    x, y = best_window(imp, 100, 100)
    assert y == 0 and 70 <= x <= 100


def test_smart_crop_ratio_and_offset() -> None:
    img = np.full((300, 600, 3), 120, np.uint8)
    cv2.circle(img, (480, 150), 50, (250, 30, 30), -1)
    r = pipelines.get("smart-crop").run(img, None, {"ratio": "1:1"}, Tier.FAST, CTX)
    assert r.image.shape == (300, 300, 3)
    x = -r.meta["offset"][0]
    assert x + 300 >= 530 and x <= 430  # the circle is inside
    assert (r.image == img[:, x : x + 300]).all()


def test_remove_seam_follows_the_cheap_path() -> None:
    energy = np.ones((6, 5), np.float32)
    path = [1, 2, 2, 3, 4, 4]
    for r, c in enumerate(path):
        energy[r, c] = 0
    assert _remove_seam(energy).tolist() == path


def test_content_aware_scale_keeps_protected_shapes() -> None:
    img = np.full((200, 300, 3), (150, 190, 230), np.uint8)
    img[140:] = (70, 110, 60)
    cv2.circle(img, (80, 90), 30, (210, 60, 50), -1)
    cv2.circle(img, (220, 90), 30, (50, 60, 210), -1)
    r = pipelines.get("content-aware-scale").run(img, None, {"width": 0.7, "height": 0.9}, Tier.FAST, CTX)
    assert r.image.shape == (180, 210, 3)
    o = r.image
    red = (o[..., 0] > 180) & (o[..., 2] < 90)
    blue = (o[..., 2] > 180) & (o[..., 0] < 90)
    assert abs(int(red.sum()) - int(np.pi * 900)) < 200 and abs(int(blue.sum()) - int(np.pi * 900)) < 200


# --- Face retouch -------------------------------------------------------------------------------------


def portrait() -> tuple[np.ndarray, list[faces_mod.Face]]:
    rng = np.random.default_rng(2)
    img = np.full((300, 300, 3), (40, 60, 90), np.uint8)
    cv2.ellipse(img, (150, 160), (80, 105), 0, 0, 360, (215, 160, 130), -1)
    noise = rng.normal(0, 10, img.shape)
    img = np.clip(img + noise, 0, 255).astype(np.uint8)
    cv2.circle(img, (120, 135), 9, (90, 70, 60), -1)  # eyes
    cv2.circle(img, (180, 135), 9, (90, 70, 60), -1)
    cv2.ellipse(img, (150, 215), (24, 9), 0, 0, 360, (225, 210, 160), -1)  # yellowish teeth
    lm = np.array([[120, 135], [180, 135], [150, 175], [128, 215], [172, 215]], np.float32)
    return img, [(70.0, 55.0, 160.0, 210.0, lm)]


def test_face_retouch_fast_smooths_skin_only() -> None:
    img, _ = portrait()
    r = pipelines.get("face-retouch").run(img, None, {"smooth": 1.0}, Tier.FAST, CTX)
    skin = (slice(150, 190), slice(100, 200))
    noise = lambda a: float(a[skin].reshape(-1, 3).astype(np.float32).std(axis=0).mean())  # noqa: E731
    assert noise(r.image) < noise(img) * 0.6
    assert np.abs(r.image[:30, :30].astype(int) - img[:30, :30].astype(int)).max() < 3  # background untouched
    assert r.meta["faces"] == 0


def test_face_retouch_best_eyes_and_teeth(monkeypatch: pytest.MonkeyPatch) -> None:
    img, found = portrait()
    monkeypatch.setattr(faces_mod, "detect_faces", lambda rgb, min_score=0.75: found)
    r = pipelines.get("face-retouch").run(img, None, {"smooth": 0.0, "eyes": 1.0, "teeth": 1.0}, Tier.BEST, CTX)
    lab0 = cv2.cvtColor(img, cv2.COLOR_RGB2LAB).astype(int)
    lab1 = cv2.cvtColor(r.image, cv2.COLOR_RGB2LAB).astype(int)
    assert lab1[130:140, 115:125, 0].mean() > lab0[130:140, 115:125, 0].mean() + 5  # brighter eye
    assert lab1[212:218, 140:160, 2].mean() < lab0[212:218, 140:160, 2].mean() - 3  # less yellow teeth
    assert r.meta["faces"] == 1


def test_face_retouch_best_without_faces(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(faces_mod, "detect_faces", lambda rgb, min_score=0.75: [])
    with pytest.raises(ValueError, match="No face"):
        pipelines.get("face-retouch").run(landscape(), None, {}, Tier.BEST, CTX)


@pytest.mark.skipif(not has_model("yunet-face"), reason="YuNet not downloaded")
def test_detect_faces_on_a_face_free_image() -> None:
    assert faces_mod.detect_faces(landscape()) == []


# --- Portrait blur ------------------------------------------------------------------------------------


def test_portrait_blur_keeps_the_masked_subject_sharp() -> None:
    img = pattern(200, 200)
    mask = np.zeros((200, 200), np.float32)
    mask[60:140, 60:140] = 1
    r = pipelines.get("portrait-blur").run(img, mask, {"blur": 1.0}, Tier.FAST, CTX)
    lap = lambda a: float(np.abs(cv2.Laplacian(cv2.cvtColor(a, cv2.COLOR_RGB2GRAY), cv2.CV_32F)).mean())  # noqa: E731
    assert lap(r.image[80:120, 80:120]) > lap(img[80:120, 80:120]) * 0.9
    assert lap(r.image[:40, :40]) < lap(img[:40, :40]) * 0.5


@pytest.mark.skipif(not (has_model("depth-anything-v2-small") and has_model("u2netp")), reason="depth model not downloaded")
def test_portrait_blur_best_with_depth() -> None:
    from dsai.pipelines.portrait import depth_map

    img = landscape()
    d = depth_map(img)
    assert d.shape == img.shape[:2] and 0 <= d.min() and d.max() <= 1
    r = pipelines.get("portrait-blur").run(img, None, {"focus": "near"}, Tier.BEST, CTX)
    assert r.image.shape == img.shape
    foggy = pipelines.get("portrait-blur").run(img, None, {"focus": "near", "fog": 1.0}, Tier.BEST, CTX)
    assert np.abs(foggy.image.astype(int) - r.image.astype(int)).mean() > 2

"""Enhance tools (docs/SELF_HOSTED_AI.md 2.7, 2.12, 2.13, 2.17).

- upscale: fast = Lanczos + gentle unsharp mask; best = Real-ESRGAN general x4v3 (BSD-3) in 256 px tiles.
- restore: auto (white balance + local contrast), denoise (non-local means), low light (illumination
  map brightening, LIME-style), sharpen. Classical, instant.
- sky-replace: sky mask from colour + brightness + connection to the top edge, refined to edges;
  procedural skies; the foreground is relit toward the new sky's colour.
- smart-crop: best crop window for a ratio from saliency (+ faces, + the subject in the best tier).
- content-aware-scale: seam carving that protects faces / the subject.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import cv2
import numpy as np
import numpy.typing as npt

from dsai.core import nets, srvgg
from dsai.core.color import gray_world
from dsai.core.mask import dilate, guided_filter
from dsai.core.matting import estimate_foreground
from dsai.core.model_cache import default_cache
from dsai.core.tiling import process_tiled
from dsai.core.types import Image, Mask, PipelineResult, RunContext, Tier
from dsai.pipelines import PipelineSpec, register
from dsai.pipelines._params import choice, num
from dsai.pipelines.faces import detect_faces

MAX_UPSCALE_OUT = 40_000_000


def _keep_alpha(src: Image, rgb: Image, alpha_size: tuple[int, int] | None = None) -> Image:
    if src.ndim == 3 and src.shape[2] == 4:
        a = src[..., 3]
        if alpha_size is not None:
            a = cv2.resize(a, alpha_size, interpolation=cv2.INTER_CUBIC)
        return np.dstack([rgb, a])
    return rgb


# --- Upscale ---------------------------------------------------------------------------------------


def upscale_classical(rgb: Image, scale: int) -> Image:
    h, w = rgb.shape[:2]
    up = cv2.resize(rgb, (w * scale, h * scale), interpolation=cv2.INTER_LANCZOS4)
    blur = cv2.GaussianBlur(up, (0, 0), 1.0 + 0.4 * scale)
    return cv2.addWeighted(up, 1.35, blur, -0.35, 0)


def upscale_esrgan(rgb: Image, scale: int, ctx: RunContext) -> Image:
    session: Any = default_cache().get("realesr-general-x4v3", loader=srvgg.loader)
    x = rgb.astype(np.float32) / 255.0
    tiles = {"n": 0}
    h, w = rgb.shape[:2]
    total = max(1, int(np.ceil(h / 192)) * int(np.ceil(w / 192)))

    def run(tile: npt.NDArray[np.float32]) -> npt.NDArray[np.float32]:
        tiles["n"] += 1
        ctx.step(0.05 + 0.9 * tiles["n"] / total, f"Upscaling ({tiles['n']}/{total})")
        out = session.run(None, {"input": np.ascontiguousarray(tile.transpose(2, 0, 1)[None])})[0][0]
        return np.clip(out.transpose(1, 2, 0), 0, 1)

    y = process_tiled(x, run, tile=224, overlap=16, scale=srvgg.UPSCALE)
    out = np.clip(y * 255.0 + 0.5, 0, 255).astype(np.uint8)
    if scale != srvgg.UPSCALE:
        out = cv2.resize(out, (w * scale, h * scale), interpolation=cv2.INTER_AREA)
    return out


def run_upscale(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    scale = int(choice(params, "scale", "2", ("2", "4")))
    h, w = image.shape[:2]
    if h * w * scale * scale > MAX_UPSCALE_OUT:
        raise ValueError(f"The result would be {w * scale}x{h * scale}; pick 2x or a smaller image (max {MAX_UPSCALE_OUT // 1_000_000} MP)")
    rgb = np.ascontiguousarray(image[..., :3])
    ctx.step(0.02, "Upscaling")
    out = upscale_esrgan(rgb, scale, ctx) if tier == Tier.BEST else upscale_classical(rgb, scale)
    ctx.step(1.0, "Done")
    # The result covers the same area at `scale` x the pixels: same place on the page.
    return PipelineResult(image=_keep_alpha(image, out, (w * scale, h * scale)), meta={"tier": tier.value, "offset": [0, 0], "scale": scale})


# --- Restore -----------------------------------------------------------------------------------------


def auto_enhance(rgb: Image, amount: float) -> Image:
    wb = gray_world(rgb)
    wb = cv2.addWeighted(rgb, 1 - 0.6 * amount, wb, 0.6 * amount, 0)
    lab = cv2.cvtColor(wb, cv2.COLOR_RGB2LAB)
    clahe = cv2.createCLAHE(clipLimit=1.5 + 1.5 * amount, tileGridSize=(8, 8))
    lab[..., 0] = cv2.addWeighted(lab[..., 0], 1 - amount, clahe.apply(lab[..., 0]), amount, 0)
    out = cv2.cvtColor(lab, cv2.COLOR_LAB2RGB)
    hsv = cv2.cvtColor(out, cv2.COLOR_RGB2HSV).astype(np.float32)
    hsv[..., 1] = np.clip(hsv[..., 1] * (1 + 0.15 * amount), 0, 255)
    return cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2RGB)


def low_light(rgb: Image, amount: float) -> Image:
    """Brighten by an estimated illumination map (max channel, edge-aware smoothed), LIME-style."""
    x = rgb.astype(np.float32) / 255.0
    illum = x.max(axis=2)
    illum = guided_filter(rgb, illum, radius=max(4, min(rgb.shape[:2]) // 60), eps=1e-3)
    gamma = 0.8 - 0.5 * amount
    target = np.power(np.clip(illum, 1e-3, 1), gamma)
    out = x * (target / np.clip(illum, 0.04, 1))[..., None]
    out = np.clip(out, 0, 1)
    denoised = cv2.fastNlMeansDenoisingColored((out * 255).astype(np.uint8), None, 3 + 4 * amount, 3 + 4 * amount, 7, 21)
    return denoised


def sharpen(rgb: Image, amount: float) -> Image:
    blur = cv2.GaussianBlur(rgb, (0, 0), 1.2)
    return cv2.addWeighted(rgb, 1 + 0.8 * amount, blur, -0.8 * amount, 0)


def run_restore(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    mode = choice(params, "mode", "auto", ("auto", "denoise", "low-light", "sharpen"))
    amount = num(params, "amount", 0.6, 0.0, 1.0)
    rgb = np.ascontiguousarray(image[..., :3])
    ctx.step(0.1, "Enhancing")
    if mode == "auto":
        out = auto_enhance(rgb, amount)
    elif mode == "denoise":
        h = 3 + 12 * amount
        out = cv2.fastNlMeansDenoisingColored(rgb, None, h, h, 7, 21)
    elif mode == "low-light":
        out = low_light(rgb, amount)
    else:
        out = sharpen(rgb, amount)
    ctx.step(1.0, "Done")
    return PipelineResult(image=_keep_alpha(image, out), meta={"tier": tier.value})


# --- Sky replace -------------------------------------------------------------------------------------

SKIES: dict[str, tuple[tuple[int, int, int], tuple[int, int, int]]] = {
    "blue": ((60, 120, 210), (175, 210, 240)),
    "sunset": ((70, 60, 140), (250, 160, 90)),
    "golden": ((120, 150, 200), (255, 205, 130)),
    "dusk": ((25, 30, 70), (190, 110, 130)),
    "overcast": ((150, 158, 168), (210, 214, 220)),
}


def sky_mask(rgb: Image) -> Mask:
    """Sky probability: bright, low-texture, blue-ish or grey, and connected to the top edge."""
    h, w = rgb.shape[:2]
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV).astype(np.float32)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    gray = cv2.GaussianBlur(gray, (0, 0), max(1.5, min(h, w) / 1000))  # ignore sensor noise / JPEG grain
    texture = cv2.GaussianBlur(np.abs(cv2.Laplacian(gray, cv2.CV_32F)), (0, 0), 3)
    blueish = ((hsv[..., 0] > 85) & (hsv[..., 0] < 135)) | (hsv[..., 1] < 40)
    cand = blueish & (hsv[..., 2] > 110) & (texture < 2.5)
    # Keep what touches the top edge.
    n, labels = cv2.connectedComponents(cand.astype(np.uint8), connectivity=4)
    top = set(np.unique(labels[0])) - {0}
    m = np.isin(labels, list(top)).astype(np.float32) if top else np.zeros((h, w), np.float32)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    # The texture test also rejects a band of sky next to every edge; take back the sky-coloured part of it.
    sky_colour = (blueish & (hsv[..., 2] > 110)).astype(np.float32)
    for _ in range(3):
        m = np.maximum(m, cv2.dilate(m, np.ones((5, 5), np.uint8)) * sky_colour)
    return np.clip(guided_filter(rgb, m, radius=max(2, min(h, w) // 250), eps=1e-4), 0, 1)


def run_sky(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    preset = choice(params, "sky", "blue", tuple(SKIES))
    relight = num(params, "relight", 0.5, 0.0, 1.0)
    rgb = np.ascontiguousarray(image[..., :3])
    h, w = rgb.shape[:2]
    ctx.step(0.1, "Finding the sky")
    m = mask if mask is not None and float(mask.max()) >= 0.5 else sky_mask(rgb)
    if float(m.mean()) < 0.01:
        raise ValueError("No sky found. Paint over the sky to select it.")
    ctx.step(0.5, "Painting the new sky")
    rows = np.nonzero(m.max(axis=1) >= 0.5)[0]
    horizon = int(rows.max()) + 1 if len(rows) else h
    top, bottom = SKIES[preset]
    t = np.clip(np.arange(h, dtype=np.float32) / max(horizon, 1), 0, 1)[:, None, None]
    sky = np.asarray(top, np.float32) * (1 - t) + np.asarray(bottom, np.float32) * t
    sky = np.broadcast_to(sky, (h, w, 3)).copy()
    rng = np.random.default_rng(3)
    clouds = cv2.resize(rng.random((6, 12)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    clouds += 0.5 * cv2.resize(rng.random((12, 24)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC)
    clouds = np.clip((clouds / 1.5 - 0.55) * 3, 0, 1) * (0.25 if preset != "overcast" else 0.1)
    sky = sky + (255 - sky) * clouds[..., None]
    ctx.step(0.8, "Relighting")
    fg = estimate_foreground(rgb, 1.0 - m).astype(np.float32)  # no old-sky glow around edges
    if relight > 0:
        sky_mean = sky[m >= 0.5].mean(axis=0)
        fg_mean = fg[m < 0.5].mean(axis=0) if (m < 0.5).any() else fg.reshape(-1, 3).mean(axis=0)
        tint = (sky_mean / np.maximum(sky_mean.mean(), 1)) / (fg_mean / np.maximum(fg_mean.mean(), 1))
        fg = fg * (1 + (tint - 1) * 0.35 * relight)
    a = m[..., None]
    out = np.clip(fg * (1 - a) + sky * a + 0.5, 0, 255).astype(np.uint8)
    ctx.step(1.0, "Done")
    return PipelineResult(image=_keep_alpha(image, out), mask=m, meta={"tier": tier.value, "sky": round(float(m.mean()), 3)})


# --- Smart crop / content-aware scale ----------------------------------------------------------------

RATIOS = {"1:1": 1.0, "4:5": 0.8, "9:16": 9 / 16, "16:9": 16 / 9, "3:2": 1.5, "2:3": 2 / 3}


def importance(rgb: Image, tier: Tier) -> npt.NDArray[np.float32]:
    """Where the interesting content is: spectral-residual saliency + faces (+ the subject in best)."""
    h, w = rgb.shape[:2]
    sal = cv2.saliency.StaticSaliencySpectralResidual_create()
    ok, smap = sal.computeSaliency(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
    imp = cv2.GaussianBlur(smap.astype(np.float32), (0, 0), max(2, min(h, w) / 100)) if ok else np.ones((h, w), np.float32)
    imp /= max(float(imp.max()), 1e-6)
    for x, y, fw, fh, _ in detect_faces(rgb):
        cv2.rectangle(imp, (int(x), int(y)), (int(x + fw), int(y + fh)), 3.0, -1)
    if tier == Tier.BEST:
        imp += 2.0 * nets.u2netp_mask(rgb, default_cache())
    return imp.astype(np.float32)


def best_window(imp: npt.NDArray[np.float32], cw: int, ch: int) -> tuple[int, int]:
    """Top-left of the cw x ch window with the most importance (integral image), slight centre bias."""
    h, w = imp.shape
    ii = cv2.integral(imp)
    sums = ii[ch:, cw:] - ii[:-ch, cw:] - ii[ch:, :-cw] + ii[:-ch, :-cw]
    ys, xs = np.mgrid[0 : sums.shape[0], 0 : sums.shape[1]].astype(np.float32)
    bias = 1 - 0.05 * (np.abs(xs - (w - cw) / 2) / max(w, 1) + np.abs(ys - (h - ch) / 2) / max(h, 1))
    y, x = np.unravel_index(int(np.argmax(sums * bias)), sums.shape)
    return int(x), int(y)


def run_smart_crop(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    ratio = RATIOS[choice(params, "ratio", "1:1", tuple(RATIOS))]
    rgb = np.ascontiguousarray(image[..., :3])
    h, w = rgb.shape[:2]
    cw, ch = (round(h * ratio), h) if w / h > ratio else (w, round(w / ratio))
    cw, ch = min(cw, w), min(ch, h)
    ctx.step(0.2, "Finding what matters")
    imp = importance(rgb, tier)
    if mask is not None and float(mask.max()) >= 0.5:
        imp += 5.0 * mask
    x, y = best_window(imp, cw, ch) if (cw, ch) != (w, h) else (0, 0)
    out = image[y : y + ch, x : x + cw].copy()
    ctx.step(1.0, "Done")
    return PipelineResult(image=out, meta={"tier": tier.value, "offset": [-x, -y], "scale": 1, "box": [x, y, cw, ch]})


def _remove_seam(energy: npt.NDArray[np.float32]) -> npt.NDArray[np.int64]:
    """Column index per row of the lowest-energy vertical seam (dynamic programming)."""
    h, w = energy.shape
    cost = energy.astype(np.float32).copy()
    side = np.empty(w + 2, np.float32)
    side[0] = side[-1] = np.inf
    for r in range(1, h):
        side[1:-1] = cost[r - 1]
        cost[r] += np.minimum(np.minimum(side[:-2], side[1:-1]), side[2:])
    seam = np.empty(h, np.int64)
    seam[-1] = int(np.argmin(cost[-1]))
    for r in range(h - 1, 0, -1):
        c = int(seam[r])
        lo = max(0, c - 1)
        seam[r - 1] = lo + int(np.argmin(cost[r - 1, lo : min(w, c + 2)]))
    return seam


def seam_carve_width(
    rgb: Image, protect: npt.NDArray[np.float32], new_w: int, ctx: RunContext, start: float, span: float
) -> tuple[Image, npt.NDArray[np.float32], npt.NDArray[np.int32]]:
    """Remove vertical seams down to new_w columns. Also returns, per output pixel, its source column."""
    img = rgb.copy()
    prot = protect.copy()
    h = img.shape[0]
    idx = np.tile(np.arange(img.shape[1], dtype=np.int32), (h, 1))
    n = img.shape[1] - new_w
    for i in range(n):
        gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32)
        energy = np.abs(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)) + np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)) + prot * 1e4
        seam = _remove_seam(energy)
        keep = np.ones(img.shape[:2], bool)
        keep[np.arange(h), seam] = False
        img = img[keep].reshape(h, -1, 3)
        prot = prot[keep].reshape(h, -1)
        idx = idx[keep].reshape(h, -1)
        if i % 8 == 0:
            ctx.step(start + span * i / max(n, 1), f"Removing seams ({i}/{n})")
    return img, prot, idx


def remap_columns(full: Image, idx: npt.NDArray[np.int32], small_w: int, out_w: int) -> Image:
    """Apply seams found on a small copy to the full image: each output column reads the source column the
    small result kept there (scaled), so the result is full resolution."""
    hh, ww = full.shape[:2]
    k = ww / small_w
    src = (idx.astype(np.float32) + 0.5) * k - 0.5
    map_x = cv2.resize(src, (out_w, hh), interpolation=cv2.INTER_LINEAR)
    map_y = np.broadcast_to(np.arange(hh, dtype=np.float32)[:, None], (hh, out_w)).copy()
    return cv2.remap(full, map_x, map_y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


MAX_CARVE_PIXELS = 500_000  # seams are found at this size, then applied to the full image


def run_carve(image: Image, mask: Mask | None, params: Mapping[str, Any], tier: Tier, ctx: RunContext) -> PipelineResult:
    """Content-aware scale: narrower or shorter while faces and the subject keep their shape."""
    width = num(params, "width", 0.8, 0.5, 1.0)
    height = num(params, "height", 1.0, 0.5, 1.0)
    full = np.ascontiguousarray(image)
    h, w = full.shape[:2]
    work = min(1.0, (MAX_CARVE_PIXELS / (h * w)) ** 0.5)
    rgb = np.ascontiguousarray(full[..., :3])
    small = cv2.resize(rgb, (round(w * work), round(h * work)), interpolation=cv2.INTER_AREA) if work < 1 else rgb
    ctx.step(0.05, "Finding what to protect")
    prot = np.clip(importance(small, tier) - 0.6, 0, None)
    prot = (prot > 0.5).astype(np.float32)
    if mask is not None and float(mask.max()) >= 0.5:
        prot = np.maximum(prot, cv2.resize(mask, (small.shape[1], small.shape[0])))
    prot = dilate(prot, 4)
    out_w, out_h = round(w * width), round(h * height)
    sw = small.shape[1]
    if out_w < w:
        small, prot, idx = seam_carve_width(small, prot, max(1, round(sw * width)), ctx, 0.1, 0.45)
        full = remap_columns(full, idx, sw, out_w)
    if out_h < h:  # shorter = the same on the transposed image
        sh = small.shape[0]
        _, _, idx = seam_carve_width(np.ascontiguousarray(small.transpose(1, 0, 2)), np.ascontiguousarray(prot.T), max(1, round(sh * height)), ctx, 0.55, 0.4)
        t = remap_columns(np.ascontiguousarray(full.swapaxes(0, 1)), idx, sh, out_h)
        full = np.ascontiguousarray(t.swapaxes(0, 1))
    ctx.step(1.0, "Done")
    return PipelineResult(image=full, meta={"tier": tier.value, "offset": [0, 0], "scale": 1})  # same top-left, same pixel size


register(PipelineSpec(task="upscale", title="Upscale", run=run_upscale, tiers=(Tier.FAST, Tier.BEST), models={Tier.BEST: ("realesr-general-x4v3",)}))
register(PipelineSpec(task="restore", title="Enhance & Restore", run=run_restore, tiers=(Tier.FAST,)))
register(PipelineSpec(task="sky-replace", title="Sky Replace", run=run_sky, tiers=(Tier.FAST,)))
register(PipelineSpec(task="smart-crop", title="Smart Crop", run=run_smart_crop, tiers=(Tier.FAST, Tier.BEST), models={Tier.BEST: ("u2netp",)}))
register(PipelineSpec(task="content-aware-scale", title="Content-Aware Scale", run=run_carve, tiers=(Tier.FAST, Tier.BEST), models={Tier.BEST: ("u2netp",)}))


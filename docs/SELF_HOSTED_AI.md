# SELF-HOSTED AI: Premium features with zero paid APIs

> Put this file in `docs/`. It **overrides** any part of `ADVANCED_FEATURES.md` that mentions external APIs (fal.ai, Replicate, OpenAI, etc.).
> Owner's decision: **every premium feature is built in-house** with Python, OpenCV, classical image processing, image morphing and **open-source pre-trained models that we download once and run ourselves**. No paid API, no API keys, no per-image cost.

---

## 0. Hard rules

1. **No external AI APIs. Ever.** No fal.ai, Replicate, OpenAI, Stability API, Remove.bg, Clipdrop or similar. A model is downloaded once (free, e.g. from Hugging Face or GitHub releases) into `models/` and runs on our own machine: in the browser (ONNX Runtime Web) or in our Python AI service.
2. **Three tiers for every feature.** Build Tier 0 first, then Tier 1, then Tier 2 where it exists. The user picks quality in the UI ("Fast", "Best", "AI Generate").
   - **Tier 0: Classical** (OpenCV, NumPy, SciPy, scikit-image): no model, instant, always works.
   - **Tier 1: Small open model** (ONNX / PyTorch on CPU or in the browser): real AI quality, runs on a normal laptop in seconds.
   - **Tier 2: Open generative model** (Stable Diffusion family, self-hosted): creates new pixels from a prompt. Runs on CPU slowly (OpenVINO / ONNX, few-step LCM) and fast on our own GPU server later.
3. **CPU-first.** The owner's laptop has no GPU. Everything in Tier 0 and Tier 1 must run acceptably on CPU. Use: ONNX Runtime (or OpenVINO) CPU, int8/fp16 quantization where quality allows, processing at 512–1024 px then upscaling the mask/result, tiling with overlap for large images, model loaded once and kept in memory, lazy loading on first use.
4. **Commercial-safe licenses only** (MIT, Apache-2.0, BSD, CreativeML OpenRAIL-M / RAIL++-M). Record every model in `ai/models.registry.json` with its license and source URL. **Banned:** anything non-commercial (RMBG-1.4/2.0, CodeFormer, FLUX.1 dev / Fill dev, SegFormer, Depth Anything V2 Base/Large, NLLB) and **AGPL** code (Ultralytics YOLOv5/v8/v11). Potrace (GPL) only if it stays server-side; prefer our own tracer.
5. **Mock provider is only a temporary placeholder** while a model file is not downloaded yet. The goal for every feature is a real Tier 0 + Tier 1 result.
6. All earlier rules still apply: results are new layers, undoable, before/after compare, Web Workers in the browser, Celery jobs on the server, tests for every pipeline.

---

## 1. Architecture

```
Browser (Web Worker)                     Python AI service (our own, local or our server)
 ├─ onnxruntime-web (WASM/WebGPU)        ├─ FastAPI + Celery worker (workers/ai)
 │   BiRefNet-lite, U²-Netp, MI-GAN,     ├─ OpenCV, NumPy, scikit-image, pymatting, numba
 │   Depth Anything V2 Small, MediaPipe  ├─ ONNX Runtime CPU / OpenVINO
 └─ OpenCV.js (WASM) for Tier 0          ├─ PyTorch CPU (Tier 1 models)
                                         └─ diffusers + OpenVINO (Tier 2, optional)
models/  ← downloaded once by scripts/download_models.py (gitignored)
```

- `workers/ai/pipelines/<feature>.py`: one file per feature, a pure function `run(image, mask, params) → result` so it can be unit-tested without the API.
- `workers/ai/core/`: model loader (singleton cache), tiling helper, mask utils (feather, dilate, erode, refine), color utils (LAB, histogram match, Reinhard transfer), blending (Poisson `cv2.seamlessClone`, Laplacian pyramid blend), shadow synthesis.
- Tier selection: `params.tier = "fast" | "best" | "generate"`; the UI greys out tiers whose model is not downloaded and offers a "Download model (180 MB)" button.
- Settings page "AI Models": list of models, size, license, downloaded yes/no, download/delete buttons.

---

## 2. Feature pipelines (build exactly like this)

### 2.1 Background Remover
- **Tier 0:** `cv2.grabCut` initialised from a centred rect or user box + `cv2.ximgproc.guidedFilter` edge refine.
- **Tier 1 (default):** **BiRefNet-lite** ONNX in the browser (MIT); fast fallback **U²-Netp** (4.7 MB, Apache-2.0).
- **Hair & edges:** build a trimap from the mask (erode = sure FG, dilate = unknown) → **pymatting** closed-form / fast alpha matting (MIT) → foreground color estimation (decontaminate color spill).
- UI: restore/erase brush on the mask, edge softness slider, output as transparent layer + optional new background (color, gradient, image, blur).

### 2.2 Magic Eraser (remove object)
- **Tier 0:** small scratches/spots → `cv2.inpaint` (Telea / Navier-Stokes). Larger areas → our own **PatchMatch exemplar inpainting** (numba or C++→WASM): fills with matching texture from the same image.
- **Tier 1 (default):** **LaMa** (big-lama, Apache-2.0) via ONNX on CPU: crop a padded box around the mask, resize to 512, inpaint, upscale, paste back with feathered blend. **MI-GAN** (MIT, check) in the browser for small images.
- Post: match noise/grain of the surroundings (add estimated noise), Poisson-blend the edge.

### 2.3 Magic Expand (outpainting)
- **Tier 0:** for plain/texture backgrounds: pad the canvas, fill new area with PatchMatch exemplar synthesis from border regions + edge-aware reflection, then Laplacian-pyramid blend at the seam. Works well for sky, walls, sand, grass, studio backgrounds.
- **Tier 1 (default):** **LaMa outpainting**: grow the canvas in steps of 128–256 px per side; each step = mask the new strip + 64 px overlap, run LaMa on 512 tiles with overlap, blend. Repeat until the target size/ratio (1:1, 4:5, 16:9, 9:16, custom) is reached.
- **Tier 2 (AI Generate):** SD inpainting (section 3) with a prompt auto-written from the image (Florence-2 caption, MIT) for scenes with new objects.
- Always: histogram-match the new area to the original, keep the original pixels untouched.

### 2.4 Object Swap / Magic Replace
Two modes, both self-hosted:
- **Mode A: Swap with an image (no generation, Tier 0+1, default).**
  1. Select the object: SAM 2 click/box (Apache-2.0) or the user's mask.
  2. Remove it: LaMa (2.2).
  3. Replacement: user uploads an image, or picks from our own asset library; auto cut-out with BG Remover (2.1).
  4. Fit: scale/rotate to the old bounding box; optional 4-point perspective (`cv2.getPerspectiveTransform`) or mesh warp to match the angle.
  5. Harmonize: Reinhard LAB color transfer from the local background ring + luminance/contrast match + color-temperature match.
  6. Light & shadow: estimate light direction from the brightness gradient of the background; synthesize contact shadow (blurred, darkened mask at the base) + cast shadow (mask sheared along light direction, blurred by distance).
  7. Blend edges: `cv2.seamlessClone` (MIXED_CLONE) on a 3–5 px feathered edge band, add matching grain.
- **Mode B: Swap with a prompt (Tier 2):** "replace the car with a red bike" → SD inpainting inside the mask (section 3), then steps 5–7.
- **Color swap** (fast, Tier 0): recolor the selected object by shifting hue/chroma in LAB inside the mask, keeping its shading.

### 2.5 Background Generator / Background Replace
- **Tier 0:** cut out subject (2.1) → new background from: our procedural generators (studio gradient with floor curve, radial light, bokeh = random blurred discs, Perlin-noise textures, geometric patterns), the owner's own background library, or a blurred/extended version of the original → harmonize (2.4 step 5) → shadow (2.4 step 6) → optional reflection (flipped, faded mask for glossy surfaces).
- **Tier 2:** prompt-based scene ("marble table, soft morning light") with SD inpainting around the subject mask, subject pixels locked.

### 2.6 Text to Image & Image Variations (Tier 2 only)
- Self-hosted **Stable Diffusion 1.5** (CreativeML OpenRAIL-M) + **LCM-LoRA** (4–8 steps) via **OpenVINO** on CPU at 512 px (roughly tens of seconds per image on a laptop; measure and show an ETA). SDXL + LCM-LoRA when a GPU server exists.
- Style presets = our own prompt templates (+ later our own LoRAs, section 4).
- Variations = img2img with a strength slider.

### 2.7 AI Upscale
- **Tier 0:** Lanczos 2x/4x + edge-preserving unsharp mask + mild denoise.
- **Tier 1 (default):** **Real-ESRGAN** (BSD-3), `realesr-general-x4v3` (small, fast on CPU) or `RealESRGAN_x4plus` (best), tiled 256–512 px with overlap; anime/illustration model for graphics.

### 2.8 Face Restore & Retouch
- Face restore: **GFPGAN v1.4** (Apache-2.0) on CPU for detected faces only, blended back with a strength slider.
- Retouch (Tier 0, browser): **MediaPipe Face Landmarker** (Apache-2.0) → skin mask → frequency separation (smooth low frequency, keep texture) + bilateral filter; blemish removal = small `cv2.inpaint` on detected spots; teeth whitening and eye brightening in LAB inside landmark masks.

### 2.9 Face & body reshape (Liquify, image morphing)
- Liquify brush: push, bloat, pucker, twirl via a displacement field on a WebGL mesh (browser).
- Face-aware sliders (eye size, smile, face width, nose, jaw): MediaPipe landmarks → target landmarks → **Thin Plate Spline / moving-least-squares warp** (`cv2.createThinPlateSplineShapeTransformer` or our own MLS).
- **Morph tool:** morph between two images/faces with Delaunay triangulation (`cv2.Subdiv2D`) + per-triangle affine warp + cross-dissolve → GIF/MP4 animation.
- Do not build face swapping onto other real people (deepfake risk).

### 2.10 Portrait / Background Blur & Depth effects
- **Depth Anything V2 Small** (Apache-2.0) ONNX in the browser → depth map.
- Lens blur with a disc/hexagon bokeh kernel scaled by depth, subject kept sharp with the BG Remover mask, bokeh highlight boost.
- Extras from depth: fog/haze, 3D parallax photo (GIF/MP4), depth-based color grading.

### 2.11 Select tools
- Select Subject: BiRefNet mask.
- Click Select: **SAM 2** (Apache-2.0); image encoder on the Python service (CPU, cache the embedding per image), mask decoder ONNX in the browser for instant clicks.
- Text Select ("the red car"): **Grounding DINO** (Apache-2.0) or **Florence-2** (MIT) box → SAM 2 mask.
- Magic Wand / Color Range: flood fill + LAB distance (Tier 0).
- Refine Edge: guided filter + pymatting.

### 2.12 Sky Replace
- Tier 0: sky mask from brightness/blue-ness + top-connectivity heuristic + guided filter.
- Tier 1: **OneFormer / Mask2Former ADE20K** (MIT, check) "sky" class on CPU.
- Replace with our own sky images or procedural gradient skies, then relight the foreground toward the new sky's color temperature.

### 2.13 Enhance, Denoise, Colorize
- 1-click enhance (Tier 0): CLAHE on L channel + gray-world/white-patch white balance + auto levels + vibrance.
- Denoise: Tier 0 `cv2.fastNlMeansDenoisingColored`; Tier 1 **NAFNet** or **SCUNet** (check license).
- JPEG artifact removal: Tier 1 FBCNN (check license) or NAFNet.
- Colorize: **Zhang et al. colorization model via `cv2.dnn`** (BSD-2) as Tier 1, DeOldify (MIT) as best.
- Low-light: Zero-DCE (check license) or Tier 0 gamma + CLAHE.

### 2.14 Grab Text (editable text from an image) & Text Remover
- OCR: **PaddleOCR** (Apache-2.0) on CPU, or Tesseract (Apache-2.0).
- For each text box: estimate font size from box height, text color from the dominant color of glyph pixels, rotation from the box angle → create an editable text layer with the closest Google Font (font finder below).
- Erase the original text: mask from glyph pixels (dilated) → LaMa.
- Font Finder: render candidate Google Fonts for the OCR'd word → compare with the image crop by HOG/SSIM features → top 5 suggestions.

### 2.15 Vector: Image Trace & Text-to-Vector
- Our own tracer (MIT-compatible): color quantization (k-means) → per-color `cv2.findContours` → Douglas-Peucker simplification → Bezier curve fitting (Schneider algorithm) → SVG. Or **VTracer** (MIT) compiled to WASM in the browser.
- Presets: logo (few colors), illustration, sketch (line art via Canny/XDoG then centerline).
- Text-to-Vector (Tier 2): SD image in flat-illustration style → our tracer → SVG.

### 2.16 Art styles & filters (Tier 0)
- Pencil sketch: `cv2.pencilSketch` / XDoG. Oil paint: `cv2.xphoto.oilPainting` or Kuwahara. Cartoon: bilateral filter + adaptive-threshold edges. Watercolor: `cv2.stylization` + paper texture. Pixel art, halftone, duotone, glitch, VHS.
- Neural style later only with models we train ourselves (section 4).

### 2.17 Content-Aware Scale & Smart Crop
- Seam carving (numba), with the BiRefNet subject mask + face boxes protected.
- Smart crop: saliency (`cv2.saliency` spectral residual) + subject mask → best window for the target ratio.

### 2.18 Product photo tools
- Auto shadow (drop, contact, cast, floating), reflection, studio backdrop, auto-center + padding for marketplaces (Amazon/Flipkart white background, square), batch mode for many product photos.

### 2.19 Mockup Generator
- Our own mockup photos (shot or generated by our Tier 2) with saved metadata: 4 corner points or a mesh, a displacement map and a shading map.
- Place a design: perspective/mesh warp → displacement (fabric folds) via `cv2.remap` → multiply shading + screen highlights.

### 2.20 Text AI without APIs
- Magic Write / captions: small open LLM self-hosted with **llama.cpp** (GGUF, CPU), e.g. **Qwen2.5-1.5B/7B-Instruct** (Apache-2.0); 1.5B for laptops. Hindi/Hinglish prompts.
- Translate Design: **IndicTrans2** (MIT) for Indian languages, run on CPU (distilled model).
- Image caption (for auto prompts and alt text): **Florence-2-base** (MIT).

---

## 3. Tier 2 generative setup (self-hosted)

- Library: `diffusers` + `optimum-intel` (OpenVINO) for CPU; plain PyTorch CUDA on a GPU server later.
- Models: **SD 1.5 inpainting** (CreativeML OpenRAIL-M) + **LCM-LoRA SD1.5** for 4–8 steps on CPU; **SDXL inpainting 0.1** (RAIL++-M) + LCM-LoRA SDXL when a GPU exists. Verify each license file before download.
- Inpaint recipe: crop around the mask with context, resize to 512 (SD1.5) / 1024 (SDXL), mask blur 8 px, strength 0.9–1.0, guidance 1–2 with LCM, paste back with seamless blend, then harmonize.
- Safety: our own NSFW check (an open classifier with a permissive license) + blocked-prompt list. Show an ETA and allow cancel.
- Free GPU for development tests: Kaggle / Google Colab notebooks in `notebooks/` (not used in production).

---

## 4. Training our own models (later, optional)

- **Fine-tune, don't train from scratch** (from-scratch generative models need huge data and GPUs).
- `training/` folder with notebooks for free Kaggle/Colab GPUs:
  - Fine-tune BiRefNet / U²-Net on our own product, portrait and Indian-context photos for better cutouts.
  - Train **LoRA** style adapters for SD 1.5 (our own illustration, poster and festival styles: Diwali, Holi, wedding cards) from images we own or create.
  - Fine-tune LaMa on our own data if eraser quality needs it.
- Export trained models to ONNX/OpenVINO, record them in `models.registry.json` as "own model", license: ours.

---

## 5. Build order and prompts

Paste one batch at a time. After each batch: tests, typecheck, lint and build pass, UI checked at desktop and 390 px, `features.json` + `STATUS.md` updated, git commit, then a short Hindi-English summary.

### Batch S0: Self-hosted AI framework
```
Read CLAUDE.md, docs/VISION.md, docs/ADVANCED_FEATURES.md and docs/SELF_HOSTED_AI.md.
SELF_HOSTED_AI.md overrides anything about external APIs: no paid API, no API keys, ever.
Build section 1 (architecture) and section 0 (rules):
- browser: onnxruntime-web in a Web Worker (WebGPU → WASM), OpenCV.js, model manager with download progress and caching
- Python AI service in workers/ai: core/ (model loader cache, tiling, mask utils, color utils, Poisson + Laplacian blending, shadow synthesis), pipelines/ folder, Celery jobs, tier param fast|best|generate
- scripts/download_models.py + ai/models.registry.json (id, url, license, size, tier, runtime); refuse banned licenses
- "AI Models" settings page; AI Studio left panel; shared mask tools; before/after slider; progress + cancel
Unit-test core utils with small synthetic images.
```

### Batch S1: Cutout & Erase
```
Implement sections 2.1 (Background Remover, all tiers + matting + refine brush), 2.2 (Magic Eraser: cv2.inpaint, our PatchMatch, LaMa, MI-GAN)
and 2.11 (Select Subject, Click Select with SAM 2, Magic Wand, Refine Edge) of docs/SELF_HOSTED_AI.md.
Download the models with the script; if a download is blocked in your environment, tell me the exact command to run myself.
```

### Batch S2: Expand, Swap, Background
```
Implement sections 2.3 (Magic Expand Tier 0 + LaMa outpainting with ratio presets), 2.4 (Object Swap Mode A with image + color swap),
2.5 (Background Generator Tier 0 with procedural backgrounds, harmonize, shadows, reflection) and 2.18 (product photo tools)
of docs/SELF_HOSTED_AI.md. Write pipeline unit tests (output size, untouched original pixels, mask edges blended).
```

### Batch S3: Enhance & Retouch
```
Implement sections 2.7 (Upscale), 2.8 (Face restore + retouch), 2.10 (Depth blur + parallax), 2.12 (Sky replace),
2.13 (Enhance, denoise, colorize, low-light) and 2.17 (Content-aware scale, smart crop) of docs/SELF_HOSTED_AI.md.
Measure CPU time for a 2000x1500 image per feature and write the results in STATUS.md.
```

### Batch S4: Warp, Morph, Art, Vector, Mockup
```
Implement sections 2.9 (Liquify, face-aware reshape, Morph tool with Delaunay + GIF/MP4 output), 2.15 (our own image tracer + VTracer WASM),
2.16 (art styles) and 2.19 (Mockup generator with our own mockup metadata format) of docs/SELF_HOSTED_AI.md.
```

### Batch S5: Text AI
```
Implement sections 2.14 (Grab Text + Text Remover + Font Finder) and 2.20 (Magic Write with llama.cpp + Qwen2.5-1.5B-Instruct GGUF,
IndicTrans2 translation, Florence-2 captions) of docs/SELF_HOSTED_AI.md. Everything runs locally on CPU.
```

### Batch S6: Self-hosted generative (Tier 2)
```
Implement section 3 of docs/SELF_HOSTED_AI.md: diffusers + OpenVINO, SD 1.5 inpainting + LCM-LoRA on CPU.
Then turn on the "AI Generate" tier for Magic Expand (2.3), Object Swap Mode B (2.4), Background Generator (2.5),
Text to Image and Variations (2.6) and Text-to-Vector (2.15). Show ETA and cancel. Add the NSFW check and blocked prompts.
Add Kaggle/Colab notebooks in notebooks/ for testing on a free GPU.
```

### Batch S7: Training (optional)
```
Create the training/ folder from section 4 of docs/SELF_HOSTED_AI.md: notebooks to fine-tune BiRefNet on our photos,
train SD 1.5 LoRA styles (Indian festival and poster styles), export to ONNX/OpenVINO and register as own models.
```

### One prompt for everything
```
Read CLAUDE.md, docs/VISION.md, docs/ADVANCED_FEATURES.md, docs/SELF_HOSTED_AI.md, docs/STATUS.md and docs/features.json.
Owner decision: all premium features are built in-house with Python, OpenCV, classical image processing, image morphing
and open-source models we run ourselves. NO external or paid AI APIs and no API keys. SELF_HOSTED_AI.md overrides other docs.
Build Batches S0 → S7 in order. For every feature build Tier 0 (classical) first, then Tier 1 (small model, CPU/browser), then Tier 2 where listed.
Use mocks only while a model file is not downloaded yet. After each batch: tests, typecheck, lint, build pass; check the UI;
update features.json and STATUS.md; git commit; give me a short Hindi-English summary and continue after I say yes.
Stop and ask me only for unclear licenses, model downloads you cannot do yourself, or anything destructive.
```

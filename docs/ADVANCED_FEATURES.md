# ADVANCED & PREMIUM FEATURES: Spec + Build Prompts

> Put this file in `docs/`. It covers every premium feature from Canva (Magic Studio), Photoshop and Illustrator that DesignStudio will offer on the Free / Low plan.
> Read together with `CLAUDE.md`, `docs/VISION.md`, `docs/PROJECT_SPEC.md`, `docs/features.json`, `docs/STATUS.md`.
> Build order is at the end (Batches A–J). Each batch has a ready-to-paste prompt.

---

## 0. Ground rules for all AI features

1. **Every AI result is a new layer or a new version of a layer.** Never overwrite the original. Each result can be undone, compared (before/after slider), and regenerated.
2. **Every AI action is a Command** (undo/redo) and shows progress (queued → running → done / failed) with a cancel button.
3. **One AI framework for all features** (Batch A). No feature talks to a model directly.
4. **Credits:** server/GPU features deduct credits only after success. Browser features cost 0 credits.
5. **Licenses:** every model goes into `ai/models.registry.json` with its license. Only commercial-use licenses are allowed (see section 9). Unknown license = STOP and ask the owner.
6. **Works without a GPU in development.** The owner's machine is a Windows laptop with no GPU server yet. So:
   - Browser models (ONNX) must work fully on the laptop.
   - Server models get a **`mock` provider** that returns a realistic fake result (for example, a blurred or tinted copy plus a "MOCK" label), so all UI, jobs, credits and tests can be built and tested now.
   - Small CPU-capable models (LaMa, Real-ESRGAN x2, GFPGAN, Depth Anything Small, PaddleOCR) get a **`local-cpu` provider** (slow but real).
   - Heavy generative models (SDXL inpaint, FLUX) run on the **`gpu-worker` provider** (RunPod/Modal later) or an **`external-api` provider** (fal.ai / Replicate, owner's API key). STOP and ask the owner before choosing a paid provider.
7. **Original assets only.** No Canva/Adobe names in the UI ("Magic Eraser" etc. are ideas; use our own names, see the tables).

---

## 1. AI framework (Batch A, build first)

### Frontend: `apps/web/lib/ai/`
- `AIProvider` interface: `run(task, input, options) → AsyncIterable<progress | result>`.
- Providers: `browserOnnx` (onnxruntime-web, WebGPU → WASM fallback, runs in a Web Worker), `server` (calls the API job endpoints).
- `modelManager`: downloads ONNX models on first use with a progress bar, caches them in the Cache Storage / IndexedDB, and shows the model size before downloading.
- `aiStore` (zustand): running jobs, progress, errors, credits left.
- Shared UI:
  - **AI Tools panel** in the left sidebar (new tab "AI Studio") grouped as: Remove · Generate · Enhance · Select · Text · Design.
  - **Mask tools** shared by every feature that needs a region: brush (size, hardness), eraser, lasso, rectangle, **click-to-select (SAM 2)**, **"select by text"** ("the dog"), invert, feather, grow/shrink.
  - **Prompt box** with suggestions, negative prompt (advanced), and "N variations" (1–4).
  - **Before/after compare slider** and a **variations picker** (pick 1 of N results).
  - Credit cost shown on every button ("2 credits").

### Backend: `apps/api` + `workers/ai`
- `POST /ai/jobs` {task, inputs (S3 keys), params} → `job_id`; `GET /ai/jobs/{id}`; WebSocket `/ws/jobs` for progress; `DELETE /ai/jobs/{id}` to cancel.
- Celery task per AI task. Inputs and outputs live in S3/MinIO (presigned upload/download).
- Provider selection per task via config: `AI_PROVIDER_<TASK>=mock|local-cpu|gpu-worker|external-api`.
- `ai/models.registry.json`: id, task, source URL, license, size, runtime (onnx-web / torch), provider support.
- `scripts/download_models.(py|ts)`: downloads models listed in the registry (the agent may not be able to download large files; write the script and document it).
- Credits ledger: reserve on start, commit on success, refund on failure or cancel.
- Rate limits per user and per plan. Safety: NSFW filter on generated images (e.g. an open-source NSFW classifier with a commercial license) and blocked-prompt list.

---

## 2. Remove & Erase

| Our name | Inspired by | What it does | Model / algorithm | Runs on | Credits |
|---|---|---|---|---|---|
| **BG Remover** | Canva BG Remover, PS Remove Background | 1-click cutout, edge refine brush (restore/erase), hair-friendly | BiRefNet (MIT), U²-Net fallback | Browser (ONNX); "HD mode" on server | 0 (HD: 1) |
| **Magic Eraser** | Canva Magic Eraser, PS Remove tool / Content-Aware Fill | Brush over an object → removed and filled naturally | LaMa (Apache-2.0); MI-GAN (MIT, check) in browser for small images | Browser (small) / server | 0 / 1 |
| **Remove People / Crowd Clean** | PS Remove distractions | Auto-detect people or wires in the background and remove them | SAM 2 + Grounding DINO / Florence-2 + LaMa | Server | 2 |
| **Text Remover** | Paid apps | Erase text/watermarks you own from an image | PaddleOCR boxes → mask → LaMa | Server | 1 |
| **Background Blur (Portrait)** | Canva Auto Focus, PS Lens Blur | Blur only the background with depth | Depth Anything V2 **Small** (Apache-2.0) + depth-based blur shader | Browser | 0 |

## 3. Generate (generative AI)

| Our name | Inspired by | What it does | Model | Runs on | Credits |
|---|---|---|---|---|---|
| **Generative Fill** | PS Generative Fill, Canva Magic Edit | Select a region + type "add sunglasses" / "replace with a red car" | SDXL Inpainting (CreativeML Open RAIL++-M) or external API | GPU / API | 4 |
| **Magic Replace** (re-imagine an object) | Canva Magic Edit | Click an object (SAM 2) → describe its replacement | SAM 2 + SDXL inpaint | GPU / API | 4 |
| **Magic Expand** | Canva Magic Expand, PS Generative Expand | Extend the canvas (any side, or to a preset ratio like 16:9 / 9:16) and fill the new area | SDXL inpaint (outpainting) | GPU / API | 4 |
| **Background Generator** | Canva BG Generator, product photo apps | Remove BG → generate a new scene from a prompt or preset ("marble table, soft light"); product keeps its shape, gets a matching shadow and relighting | BiRefNet + SDXL inpaint around the mask + IC-Light (check license) for relighting | GPU / API | 4 |
| **Sky Replace** | PS Sky Replacement | Detect sky → replace with preset or generated sky, auto color-match the foreground | Mask2Former/OneFormer ADE20K sky class (MIT, check) + color transfer | Server | 1 |
| **Text to Image** | Canva Magic Media, Firefly | Prompt + style presets (photo, 3D, anime-free original styles, watercolor, flat illustration) + aspect ratio | FLUX.1 **schnell** (Apache-2.0) | GPU / API | 4 |
| **Image Variations / Reimagine** | Firefly, Midjourney | Generate similar images from a reference image | SDXL img2img (strength slider) | GPU / API | 4 |
| **Text to Vector / Icon** | Illustrator Text to Vector Graphic | Prompt → clean SVG (icon, scene, pattern) | FLUX.1 schnell in flat style → VTracer (MIT) → SVG cleanup | GPU + browser | 4 |
| **Pattern Generator** | Illustrator Pattern, Firefly | Seamless tileable pattern from a prompt | FLUX/SDXL with seamless tiling (circular padding) | GPU / API | 4 |
| **Mockup Generator** | Canva Mockups, Illustrator Mockup | Place a design on a t-shirt, mug, phone, poster, packaging with perspective and folds | Perspective/mesh warp + displacement map + multiply shading (algorithm); original mockup photos | Browser | 0 |

## 4. Enhance & Retouch

| Our name | Inspired by | What it does | Model / algorithm | Runs on | Credits |
|---|---|---|---|---|---|
| **AI Upscale 2x / 4x** | PS Super Resolution, Canva Enhancer | Sharper bigger image | Real-ESRGAN (BSD-3) | Server (2x CPU ok) | 1 / 2 |
| **Face Restore** | Remini, PS Neural Filters | Fix blurry/old faces | GFPGAN (Apache-2.0) | Server | 1 |
| **Photo Enhancer (1-click)** | Canva Enhance, Lightroom Auto | Auto exposure, white balance, contrast, saturation, denoise | CLAHE + gray-world WB + NAFNet denoise (MIT) | Browser / server | 0 / 1 |
| **Denoise & JPEG Fix** | PS Denoise, Neural JPEG artifact removal | Remove noise and compression blocks | NAFNet (MIT) | Server | 1 |
| **Colorize** | PS Neural Colorize | Black & white → color | DeOldify (MIT) or DDColor (check license) | Server | 1 |
| **Skin Smooth & Face Retouch** | Canva Face Retouch, PS Smart Portrait | Smooth skin keeping texture, remove blemishes, whiten teeth, brighten eyes (sliders) | MediaPipe Face Landmarker (Apache-2.0) + frequency separation / bilateral filter | Browser | 0 |
| **Face-aware Liquify** | PS Liquify | Sliders for eyes, smile, face width, plus free liquify brush (push, bloat, pucker) | MediaPipe landmarks + WebGL mesh warp | Browser | 0 |
| **Harmonize** | PS Harmonize | Match a pasted cutout's color and light to the background | Reinhard color transfer + luminance match; IC-Light optional | Browser / server | 0 / 2 |
| **Content-Aware Scale** | PS Content-Aware Scale | Resize an image without squashing people/objects | Seam carving + saliency/subject mask protection | Browser (worker) | 0 |
| **Smart Crop** | Canva, Lightroom | Auto-crop to a ratio keeping the subject centered | Saliency / subject mask | Browser | 0 |
| **Style Transfer & Art Filters** | PS Neural Style | Turn a photo into sketch, oil paint, cartoon, watercolor | Algorithmic filters first (XDoG sketch, Kuwahara oil); neural styles later with licensed models | Browser | 0 |
| **Duotone & Color Grading** | Canva Duotone, Lightroom | Duotone presets, split toning, LUT import (.cube) | WebGL | Browser | 0 |

## 5. Select & Cutout tools

| Our name | Inspired by | What it does | Model | Runs on |
|---|---|---|---|---|
| **Select Subject** | PS Select Subject | 1-click main subject selection | BiRefNet mask | Browser |
| **Click Select** | PS Object Selection | Click points (+/−) or draw a box → precise object mask | SAM 2 (image encoder on server or WebGPU; mask decoder in browser) | Server + browser |
| **Text Select** | PS / Firefly | Type "the red car" → mask | Grounding DINO (Apache-2.0) or Florence-2 (MIT) + SAM 2 | Server |
| **Magic Grab** | Canva Magic Grab | Select an object → lift it into its own movable layer → fill the hole behind | SAM 2 + LaMa | Server (1 credit) |
| **Sticker / Cutout Outline** | Canva Shadows, sticker effect | White or colored outline around a cutout, drop / soft / curved shadow, glow | Alpha dilation + blur (algorithm) | Browser |
| **Refine Edge** | PS Select and Mask | Edge radius, smooth, feather, decontaminate colors | Guided filter / matting refinement | Browser |

## 6. Text & Typography AI

| Our name | Inspired by | What it does | Model | Runs on | Credits |
|---|---|---|---|---|---|
| **Grab Text** | Canva Grab Text | Turn text inside an image into editable text layers (and erase the original) | PaddleOCR (Apache-2.0) + LaMa + font matching | Server | 1 |
| **Font Finder** | Illustrator Retype, WhatTheFont | Suggest the closest Google Fonts for text in an image | Render Google Fonts glyphs → embedding similarity (experimental) | Server | 0 |
| **Magic Write** | Canva Magic Write | Write/rewrite captions, headings, bullet points; tone and length options; Hindi/Hinglish support | Open LLM (e.g. Qwen2.5-7B, Apache-2.0) or external API | Server | 1 |
| **Translate Design** | Canva Translate | Translate all text layers (Hindi + other Indian languages), auto-fit text boxes | IndicTrans2 (MIT) for Indian languages; LLM fallback | Server | 1 |
| **Text Effects Pro** | Canva / Illustrator | Curved, warp (arc, wave, flag, bulge), 3D extrude, gradient text, image-fill text, neon, glitch, outline | Canvas/SVG algorithms (envelope distort) | Browser | 0 |

## 7. Design automation (Canva Magic Studio style)

| Our name | Inspired by | What it does | How | Credits |
|---|---|---|---|---|
| **Magic Resize** | Canva Magic Switch | One design → many sizes (Instagram post/story, YouTube thumbnail, A4, etc.) with smart re-layout | Constraint/anchor-based layout rules + text auto-fit; creates new pages or new designs | 0 |
| **Magic Design** | Canva Magic Design | Prompt or uploaded photo → several complete designs | LLM writes text + picks layout from our own template library + palette from photo | 2 |
| **Brand Kit Apply** | Canva Brand Kit | 1-click apply brand colors and fonts to any design/template | Palette + font role mapping (heading/body) | 0 |
| **Generative Recolor** | Illustrator Generative Recolor | Prompt ("sunset", "pastel") or palette → recolor a whole vector/design | LLM or rules → palette; map existing colors by luminance order | 0–1 |
| **Color Palette from Image** | Canva, Adobe Color | Extract 5–8 colors, harmony suggestions | k-means in LAB + color harmony rules | 0 |
| **Magic Animate** | Canva Magic Animate | 1-click animation style for a whole design (fade, slide, pop, typewriter) | Animation presets on a timeline | 0 |
| **Smart Layout / Auto Arrange** | Canva | Auto-align a messy selection into grid/stack with equal spacing | Layout algorithm | 0 |
| **QR, Charts, Tables, Frames, Grids** | Canva Elements | Editable QR codes, charts from data, photo frames/grids | Algorithms | 0 |

## 8. Photoshop & Illustrator pro tools (non-AI)

**Photoshop:** curves, levels, HSL, selective color, channel mixer; adjustment layers; blend modes (all 16); layer masks + clipping masks; smart objects (non-destructive transforms); layer styles (drop shadow, inner shadow, stroke, glow, bevel, color/gradient overlay); brush engine (size, hardness, opacity, flow, pressure), eraser, gradient tool, paint bucket; healing brush, spot healing, clone stamp, patch tool; dodge/burn, sponge, blur/sharpen brush; lasso, polygonal lasso, magic wand, quick selection, color range; transform: free, skew, distort, perspective, warp, puppet warp; perspective crop; history panel with snapshots; PSD import/export (ag-psd).

**Illustrator:** pen tool, curvature tool, node editing (add/delete/convert anchor), pathfinder (unite, minus front, intersect, exclude, divide), shape builder, width tool (variable stroke), blend tool, envelope distort / warp, repeat (radial, grid, mirror), offset path, outline stroke, compound paths, clipping paths, symbols (reusable components), pattern maker, gradient mesh (later), image trace (VTracer in browser via WASM; Potrace only on server because it is GPL), text on path, text to outlines, artboards (multiple sizes in one file), SVG/PDF/EPS export (EPS later).

---

## 9. Model license list (allowed for commercial use; verify each before shipping)

| Model | License |
|---|---|
| BiRefNet | MIT |
| U²-Net | Apache-2.0 |
| LaMa | Apache-2.0 |
| MI-GAN | MIT (check) |
| SAM 2 | Apache-2.0 |
| Grounding DINO | Apache-2.0 |
| Florence-2 | MIT |
| Real-ESRGAN | BSD-3 |
| GFPGAN | Apache-2.0 |
| NAFNet | MIT |
| DeOldify | MIT |
| Depth Anything V2 **Small** | Apache-2.0 (Base/Large are non-commercial, do not use) |
| FLUX.1 **schnell** | Apache-2.0 |
| SDXL Base / Inpainting | CreativeML Open RAIL++-M (commercial OK, use restrictions apply) |
| PaddleOCR, Tesseract | Apache-2.0 |
| MediaPipe | Apache-2.0 |
| VTracer | MIT |
| IndicTrans2 | MIT |
| Qwen2.5-7B | Apache-2.0 |

**Do NOT use:** RMBG-1.4/2.0 (non-commercial), CodeFormer (non-commercial), FLUX.1 dev / FLUX.1 Fill dev (non-commercial), SegFormer (NVIDIA non-commercial), Depth Anything V2 Base/Large, NLLB (CC-BY-NC).

---

## 10. Add to `features.json`

Add every feature in sections 2–8 that is not already in `features.json` as a new entry (`id`, `name`, `phase`, `priority`, `runsOn`, `tech`, `credits`, `status: "todo"`), in a new module `"ai-studio"` or the matching existing module. Update the totals in `STATUS.md`.

---

## 11. Build order and prompts

Paste one batch at a time. After each: tests, typecheck, lint and build must pass, the UI must be checked at desktop and 390px width, `features.json` + `STATUS.md` updated, and a git commit made.

### Batch A: AI framework
```
Read CLAUDE.md, docs/VISION.md, docs/ADVANCED_FEATURES.md and docs/STATUS.md.
Build section 1 (AI framework) of ADVANCED_FEATURES.md, following section 0 (ground rules):
- web: lib/ai (AIProvider, browserOnnx provider in a Web Worker with WebGPU→WASM fallback, server provider, modelManager with download progress + cache, aiStore)
- the "AI Studio" left-panel tab with groups Remove · Generate · Enhance · Select · Text · Design (buttons disabled until each feature lands)
- shared mask tools (brush, eraser, lasso, rectangle, invert, feather, grow/shrink), prompt box, before/after slider, variations picker, credit cost labels
- api + workers/ai: AI job endpoints, WebSocket progress, Celery tasks, provider config (mock|local-cpu|gpu-worker|external-api), models.registry.json, download script, credits ledger (reserve/commit/refund)
- a mock provider for every server task so everything is testable without a GPU
Also do section 10 (add all new features to features.json). Tests for the job lifecycle and the credits ledger.
```

### Batch B: Remove & Erase
```
Implement section 2 of docs/ADVANCED_FEATURES.md: BG Remover (BiRefNet ONNX in the browser + edge refine brush + HD server mode),
Magic Eraser (browser model for small images, LaMa on server), Background Blur (Depth Anything V2 Small), Text Remover, Remove People.
Results are new layers, undoable, with before/after compare. Use the mock provider where the model cannot run locally.
```

### Batch C: Select & Cutout
```
Implement section 5: Select Subject, Click Select (SAM 2 with +/- points and box), Text Select (Grounding DINO or Florence-2 + SAM 2),
Magic Grab (lift object to its own layer + fill behind), Sticker outline / shadows / glow, Refine Edge.
Every selection feeds the shared mask system so other AI tools can use it.
```

### Batch D: Enhance & Retouch
```
Implement section 4: AI Upscale 2x/4x, Face Restore, 1-click Photo Enhancer, Denoise & JPEG fix, Colorize,
Skin Smooth & Face Retouch sliders, Face-aware Liquify + liquify brush, Harmonize, Content-Aware Scale, Smart Crop,
Art filters (sketch, oil, cartoon, watercolor), Duotone and .cube LUT import.
Browser features run in Web Workers; server features use the job system.
```

### Batch E: Generative AI
```
Implement section 3: Generative Fill, Magic Replace, Magic Expand (any side + ratio presets), Background Generator (with shadow and relighting),
Sky Replace, Text to Image (style presets, aspect ratios, 1–4 variations), Image Variations, Text to Vector, Pattern Generator, Mockup Generator.
Build the provider abstraction so SDXL-inpaint / FLUX.1 schnell can run on a GPU worker OR an external API; default to mock.
Add the NSFW filter and blocked-prompt list. STOP and ask me before connecting any paid API or GPU provider.
```

### Batch F: Text & Typography AI
```
Implement section 6: Grab Text (OCR → editable text layers + erase original), Font Finder (experimental),
Magic Write (captions, headings, tone/length, Hindi/Hinglish), Translate Design (IndicTrans2 + auto-fit text),
Text Effects Pro (curve, warp styles, 3D extrude, gradient/image-fill text, neon, glitch, outline).
```

### Batch G: Design automation
```
Implement section 7: Magic Resize (smart re-layout to many sizes), Magic Design (prompt/photo → several designs from our own templates),
Brand Kit Apply, Generative Recolor, Color Palette from Image, Magic Animate presets, Smart Layout / Auto Arrange,
QR codes, charts from data, tables, photo frames and grids.
```

### Batch H: Photoshop pro tools
```
Implement the Photoshop list in section 8: adjustment layers (curves, levels, HSL, selective color, channel mixer), all blend modes,
layer + clipping masks, smart objects, layer styles, brush engine, healing/clone/patch, dodge/burn, all selection tools,
free/skew/distort/perspective/warp/puppet transforms, perspective crop, history snapshots, PSD import/export.
Consider moving heavy photo rendering to a WebGL layer behind the CanvasEngine interface if Fabric becomes slow; ask me first.
```

### Batch I: Illustrator vector tools
```
Implement the Illustrator list in section 8: pen + curvature tools, node editing, pathfinder, shape builder, width tool, blend tool,
envelope distort, repeat (radial/grid/mirror), offset path, outline stroke, compound and clipping paths, symbols, pattern maker,
image trace (VTracer WASM in the browser), text on path, text to outlines, multiple artboards, SVG/PDF export of vectors.
```

### Batch J: Polish, plans and performance
```
Go through all ai-studio features: consistent UI, keyboard shortcuts, loading states, error messages in simple English,
mobile layout for AI tools, credits shown everywhere, plan limits from PROJECT_SPEC section 7, Playwright smoke tests for
BG remove, magic eraser, generative fill (mock) and export. Measure performance on a 4000x3000 image and fix slow paths.
```

### One prompt to run everything in order
```
Read CLAUDE.md, docs/VISION.md, docs/ADVANCED_FEATURES.md, docs/STATUS.md and docs/features.json.
Build Batches A → J of ADVANCED_FEATURES.md in order, using the loop in VISION.md section 4.
After each batch: tests, typecheck, lint, build pass; check the UI; update features.json and STATUS.md; git commit;
then give me a short Hindi-English summary of what works and how to test it, and continue only after I say yes.
Use the mock provider for anything that needs a GPU. STOP and ask me for paid APIs, GPU providers, unclear licenses,
or anything destructive.
```

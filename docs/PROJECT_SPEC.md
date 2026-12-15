# PROJECT SPEC: Design & Photo Editing Platform

> Working name: **DesignStudio** (rename anytime)
> Goal: Canva + Photoshop + Illustrator style editor in the browser. Premium features of those tools (BG remove, magic eraser, upscale, brand kit, transparent export, magic resize) are offered on Free / Low plans by using open-source models and in-browser processing.

---

## 1. Product principles

1. **Browser-first processing.** Anything that can run on the client (filters, adjustments, small AI models, PNG/JPG export) runs in the browser → near-zero server cost → can be free.
2. **Server GPU only for heavy AI** (upscale 4x, generative fill, text-to-image), metered by credits.
3. **Non-destructive editing.** The original image is never modified; edits are a stack of operations stored in the project JSON.
4. **Project = JSON.** A design is saved as a JSON document (scene graph), not as a flattened image.
5. **Original assets only.** No copied Canva/Adobe templates, icons or branding. Fonts: Google Fonts / OFL only. Stock: Unsplash / Pexels APIs.

---

## 2. Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | Next.js 14+ (App Router), React, TypeScript | |
| Styling | Tailwind CSS + shadcn/ui | |
| State | Zustand (editor state) + TanStack Query (server data) | |
| Canvas engine | Fabric.js v6 (Phase 1–3) | Abstract behind `CanvasEngine` interface so it can be swapped for PixiJS/WebGL later |
| Image filters | WebGL shaders (glfx-style) + OpenCV.js (WASM) | |
| Browser AI | onnxruntime-web (WebGPU → WASM fallback) | BG removal, select subject |
| Backend API | Python 3.11+, FastAPI, Pydantic v2, SQLAlchemy 2 | |
| DB | PostgreSQL 16 | |
| Queue | Redis + Celery (or RQ) | |
| Storage | S3-compatible (MinIO locally, Cloudflare R2 in prod) | |
| AI workers | PyTorch, separate Docker image, GPU | LaMa, Real-ESRGAN, SAM 2, BiRefNet, FLUX.1 schnell |
| Export worker | Pillow, pyvips, Skia (skia-python), ffmpeg, pikepdf/reportlab | Print PDF, CMYK, video |
| Auth | Auth.js (NextAuth) Google + email, JWT to API | |
| Payments | Razorpay (India), Stripe later | |
| Dev env | Docker Compose | |

---

## 3. Architecture

```
Browser (Next.js)
 ├─ Editor UI (panels, toolbar, layers)
 ├─ CanvasEngine (Fabric.js)
 ├─ Filters (WebGL / OpenCV.js WASM)
 └─ Browser AI (onnxruntime-web)  ← free, zero server cost
        │ REST + WebSocket (job status)
        ▼
API server (FastAPI)
 ├─ auth, users, projects, templates, assets, plans, credits
 └─ creates jobs ─► Redis queue
                     ├─► AI worker (GPU)   → results to S3
                     └─► Export worker     → files to S3
PostgreSQL (users, projects JSON, credits)   S3/R2 + CDN (images, exports)
```

---

## 4. Monorepo folder structure

```
designstudio/
├─ apps/
│  ├─ web/                      # Next.js frontend
│  │  ├─ app/                   # routes: /, /dashboard, /editor/[id], /login, /pricing
│  │  ├─ components/
│  │  │  ├─ editor/             # Toolbar, LeftPanel, RightPanel, LayersPanel, TopBar, ExportDialog
│  │  │  └─ ui/                 # shadcn components
│  │  ├─ lib/
│  │  │  ├─ engine/             # CanvasEngine interface + fabric implementation
│  │  │  ├─ filters/            # WebGL/OpenCV filter pipeline
│  │  │  ├─ ai/                 # onnxruntime-web wrappers (bgRemove, segment)
│  │  │  ├─ export/             # client-side export (png/jpg/webp/svg/pdf)
│  │  │  ├─ history/            # undo/redo command stack
│  │  │  └─ schema/             # project JSON types + zod validation
│  │  ├─ store/                 # zustand stores
│  │  └─ public/models/         # ONNX model files (gitignored, downloaded by script)
│  └─ api/                      # FastAPI backend
│     ├─ app/
│     │  ├─ main.py
│     │  ├─ routers/            # auth, projects, assets, templates, jobs, billing
│     │  ├─ models/             # SQLAlchemy
│     │  ├─ schemas/            # Pydantic
│     │  ├─ services/
│     │  └─ core/               # config, security, db
│     └─ alembic/
├─ workers/
│  ├─ ai/                       # GPU worker: tasks/bg_remove.py, inpaint.py, upscale.py, segment.py, generate.py
│  └─ export/                   # tasks/render_pdf.py, render_video.py, convert.py
├─ packages/
│  └─ shared/                   # shared TS types (project schema) if needed
├─ infra/
│  └─ docker-compose.yml        # postgres, redis, minio, api, workers, web
├─ docs/
│  ├─ PROJECT_SPEC.md
│  └─ features.json
└─ CLAUDE.md                    # rules for AI coding agents
```

---

## 5. Project JSON schema (core)

```json
{
  "version": 1,
  "id": "uuid",
  "name": "Untitled design",
  "pages": [
    {
      "id": "uuid",
      "width": 1080,
      "height": 1080,
      "background": { "type": "color", "value": "#ffffff" },
      "layers": [
        {
          "id": "uuid",
          "type": "text | image | shape | group | vector-path",
          "name": "Layer 1",
          "x": 0, "y": 0, "width": 100, "height": 100,
          "rotation": 0, "opacity": 1, "visible": true, "locked": false,
          "blendMode": "normal",
          "props": {},
          "adjustments": [],
          "mask": null
        }
      ]
    }
  ],
  "brandKit": { "colors": [], "fonts": [], "logos": [] },
  "meta": { "createdAt": "", "updatedAt": "" }
}
```

- `props` depends on `type` (text: content, fontFamily, fontSize, fill, stroke, shadow, curve; image: assetId, crop, filters; shape: kind, fill, stroke, radius).
- `adjustments`: ordered list like `{ "op": "brightness", "value": 0.1 }` → non-destructive.

---

## 6. Export system spec

| Option | Values |
|---|---|
| Format | PNG, JPG, WebP, AVIF, SVG, PDF (standard), PDF (print), GIF, MP4 |
| Quality | 10–100 (JPG/WebP/AVIF) |
| Scale | 0.5x, 1x, 2x, 3x, 4x, custom px |
| DPI | 72, 150, 300 (written to file metadata) |
| Transparent BG | PNG, WebP, AVIF |
| Target size | "under N KB" → binary search on quality, then scale |
| Pages | current / all / selected; multiple → ZIP |
| Print PDF | CMYK, bleed (3mm default), crop marks (server export worker) |

Client-side: PNG/JPG/WebP/SVG/simple PDF. Server-side: AVIF (if browser lacks), print PDF, GIF, MP4, batch ZIP.

The export dialog must show an **estimated file size** before download.

---

## 7. Plans & limits

| | Free | Pro (₹99–199/month) |
|---|---|---|
| All editing tools | ✓ | ✓ |
| Browser BG remove | Unlimited | Unlimited |
| Export | Up to 2x / 300 DPI | Up to 4K / 4x |
| Transparent PNG, brand kit | ✓ | ✓ |
| Server AI credits | 10 / day | 500 / month |
| Generative fill, text-to-image | Uses credits | Uses credits |
| Print PDF (CMYK) | ✗ | ✓ |
| Cloud storage | 1 GB | 50 GB |

Credit costs (tunable in config): upscale 2x = 1, upscale 4x = 2, magic eraser = 1, face restore = 1, generative fill = 4, text-to-image = 4.

---

## 8. Phases

| Phase | Scope | Est. |
|---|---|---|
| 0 | Research, UI design, repo setup | 2–3 weeks |
| 1 (MVP) | Canvas editor, text/shapes/images, layers, undo/redo, basic filters, crop, export with quality/size | 6–8 weeks |
| 2 | Auth, cloud save, dashboard, templates, brand kit, browser BG remove, auto enhance, stock photos | 4–6 weeks |
| 3 | Server AI (magic eraser, upscale, select subject, face restore), credits, payments | 6–8 weeks |
| 4 | Pro photo tools (masks, blend modes, healing, curves) + vector (pen tool, booleans, SVG) | 8–10 weeks |
| 5 | Generative fill, text-to-image, animation/MP4, collaboration, mobile | Ongoing |

Detailed feature list with phase + priority: `docs/features.json`.

---

## 9. Model licenses (verify before shipping)

| Model | Use | License (check) |
|---|---|---|
| BiRefNet / RMBG / U²-Net | BG remove | MIT / check RMBG version (RMBG-1.4 is non-commercial) |
| LaMa | Inpainting / magic eraser | Apache-2.0 |
| SAM 2 | Segmentation | Apache-2.0 |
| Real-ESRGAN | Upscale | BSD-3 |
| GFPGAN | Face restore | Apache-2.0 (CodeFormer is non-commercial) |
| FLUX.1 schnell | Text-to-image / fill | Apache-2.0 |
| Potrace / VTracer | Vector trace | GPL-2 / MIT (Potrace GPL → run server-side only) |
| Tesseract / PaddleOCR | OCR | Apache-2.0 |

# Windows offline editor upgrade

## Start here

Run `Open DesignStudio.cmd` from the project root. See [Windows setup](WINDOWS.md). This launches the existing editor in a desktop-style app window; it is not a standalone EXE installer. The Python API binds to loopback and runs jobs inline, without Docker, Redis, credentials, or a paid service.

## What's in this release

| Tool | Local implementation |
| --- | --- |
| Background Remover | Fast uses seeded OpenCV GrabCut. Best uses BiRefNet Lite, keeps complete detected subjects touched by a brush hint, and refines the edges. |
| Object Eraser | Mark an object with Brush, Click, or Color selection. Fast uses OpenCV; Best uses LaMa. Set edge/shadow coverage to zero when pixels outside the exact selection must not change. |
| Expand Image | Fast extends surrounding color and texture. Best uses local LaMa with seam blending. Both keep the original pixels intact. This is not prompt-based image generation. |
| Face Swap | Upload a second consenting portrait. Existing YuNet detects one face per photo; OpenCV aligns color and face geometry and blends into a new layer. Use similar, front-facing portraits. |
| Face Retouch | Existing skin, eye, and teeth adjustments now honor selections across all adjustments. Use the mask to isolate one face. |

## Project map

- `apps/web`: editor UI, Fabric canvas and command history, masks, exports and browser workers.
- `apps/api`: typed FastAPI boundary, job state, validation, results and progress.
- `workers/ai/dsai/core`: shared image and mask math, model loading, and blending.
- `workers/ai/dsai/pipelines`: separate implementations for cutout, eraser, expansion, face swap and retouch.
- `ai/models.registry.json` and `models/`: model metadata and local weights; model availability and distribution licenses are separate from app code.
- `scripts/windows`: Windows app window, dependency setup and local-service diagnostics. `infra/` remains available for development or hosting.

No paid inference API and no new major dependency. Initial application and model downloads may require internet; when dependencies and weights are installed, the listed AI jobs run on the PC. Fonts and other external design resources are separate. Compute quality and speed depend on the model and the user's hardware. Benchmark on a representative portrait/product-photo set before claiming commercial-tool parity. Prompt-driven fill, an installer, and the rest of the product roadmap are separate work.


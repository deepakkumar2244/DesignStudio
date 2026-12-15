# DesignStudio

## 1. Install on Windows

1. Open [DesignStudio for Windows x64](https://github.com/deepakkumar2244/DesignStudio/releases/latest) and download **DesignStudio-Setup-x64.exe**. Use 64-bit Windows 10 or 11. The download is about 273 MB. The installer includes the runtimes; you do not need to install Node.js, Python, Docker, or an API key.
2. Compare the downloaded file with the SHA-256 checksum listed in the release:
   ```powershell
   Get-FileHash "$env:USERPROFILE\Downloads\DesignStudio-Setup-x64.exe" -Algorithm SHA256
   ```
   This build is unsigned. If Windows warns you, check the source and checksum before deciding whether to continue. Do not disable SmartScreen.
3. Run the installer and open **DesignStudio** from the Start menu. It installs for the current user without administrator rights and opens the local editor in an app window. If Edge is unavailable, the launcher can open it in your default browser.
4. For model-based tools, open **AI Tools → AI models on this device**, choose a model, and wait for **Ready offline**. Internet is needed for the first model download. Once its required model is installed, the tool can process images locally without a paid AI service.
5. To uninstall, use Windows **Settings → Apps → Installed apps → DesignStudio**. The app intentionally leaves your local data under `%LOCALAPPDATA%\DesignStudio\Data` in place.

## What is DesignStudio?

A free design and photo editor with a **Windows desktop installer** and a **browser-based editor** you can run from source. Several capabilities commonly found in paid Canva or Photoshop workflows, such as background removal, object cleanup, and canvas expansion, are available here without a subscription. This is not affiliated with either product and does not promise the same features or results.

## Features

| Tool | What you can do |
| --- | --- |
| Layers, text and shapes | Arrange and align elements; edit text and shapes; undo changes. |
| Photo editing | Crop, adjust and filter images. |
| Background remover | Cut out a subject; use a brush hint or an optional local model for more control. |
| Object eraser | Mark an area with a brush or selection and fill it using local processing. Results depend on the surrounding image. |
| Expand image | Extend the canvas and fill the edges using surrounding content. This is not prompt-based generative fill. |
| Face retouch | Apply selected adjustments to a face. Use only photos you have permission to edit. |
| Export | Download the edited design using the formats offered in the export dialog. |

Screenshots use sample artwork. Dashed AI tool cards marked **Soon** are not included as working features.

## Screenshots

These screens were captured from **DesignStudio Preview 0.2.2** with synthetic sample artwork. The downloadable installer above is **0.2.1**; its controls may look slightly different.

![Editor workspace with a selected image on the canvas, photo tools on the left and layer properties on the right](docs/public/01-designstudio-workspace.png)

![Background Remover with mask tools, edge settings, and a preview area](docs/public/02-designstudio-background-remover.png)

![Model manager showing installed models marked Ready offline and optional downloads](docs/public/03-designstudio-on-device-models.png)


## Editing workflow

![Workflow: import an image, arrange layers, edit or run an AI tool locally, then export](docs/public/workflow.svg)

1. **Import** a photo or start with an empty canvas.
2. **Edit** with layers, text, shapes, filters, or adjustments.
3. **Choose an AI tool** on a selected image. If a tool offers a model-based mode, download its model first. Use a brush or selection where the tool asks for one.
4. **Review** the result and adjust composition. Keep a copy of your original image.
5. **Export** locally. Drafts stay in the editor's browser profile; a different browser or desktop profile will not automatically see them.

## 2. Run from source

### Windows with the source launcher

Install Node.js 20+, pnpm 9 and uv. The first setup downloads dependencies. From the checkout root:

```powershell
& '.\Open DesignStudio.cmd' -Setup
```

On later launches, double-click **Open DesignStudio.cmd**. To open it in your browser instead of Edge app mode, pass `-Browser`. See [Windows source setup and troubleshooting](docs/WINDOWS.md).

### Local web development

The web portion is a Next.js browser app; there is no separate public hosted editor in this release. Local AI requests use the FastAPI sidecar and Python workers. For the local web setup, install Node.js 20+, pnpm 9 and uv (Python 3.11).

```sh
pnpm install --frozen-lockfile
```

Start the API first in one terminal:

```sh
cd apps/api
uv sync --locked
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
```

In another terminal, at the repository root:

```sh
pnpm dev
```

Open `http://localhost:3000/editor/new`. Local editor/AI use does not need Docker. The optional Docker Compose file is for development services, not a public deployment configuration. See the [local AI guide](docs/SELF_HOSTED_AI.md) for model setup and the [installer build notes](docs/WINDOWS-INSTALLER.md) to package Windows from source.

### How the components fit together

- **`apps/web`**: Next.js, React and TypeScript UI, Fabric.js canvas, layers, exports and optional browser workers.
- **`apps/api`**: FastAPI, running on the current computer in desktop mode.
- **`workers/ai`**: local Python, OpenCV and ONNX Runtime image processing.
- **`scripts/installer`**: C# launcher and NSIS installer that start the web editor and API together on Windows.
- **`ai/models.registry.json`**: model metadata, checksums and model-specific terms. Model weights are **not** included in the repository or installer.

On a new PC, model performance depends on CPU, GPU, RAM, and the selected tool. Third-party dependencies and models retain their own licenses.

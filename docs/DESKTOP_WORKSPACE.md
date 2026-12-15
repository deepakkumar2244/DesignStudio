# Desktop workspace

The Windows editor keeps one canvas and the existing nondestructive editing engine.

- Start with an image from the Edit panel, with Import image in the header, or by dragging a file onto the canvas.
- Select an image to reveal Crop, Remove BG, Magic Eraser, and Expand above the canvas. The More tools menu and AI Tools sidebar expose the rest.
- Search tools with Ctrl+K. Use Focus mode to hide the side panels without changing your design or panel selection.
- Undo and redo are always in the header. The bottom bar shows zoom, actual page size on larger screens, and fit-to-view.
- The right-side Properties panel can be hidden on desktop; Layers remains available in the left sidebar at every width.
- Export uses the same PNG, JPEG, WebP, SVG and PDF workflows. Local drafts still use this app or browser profile; exporting a file is the way to share a design image.

## Installed app

The Windows installer uses the same workspace, with its own app profile and local AI service. In the installed app, open AI Tools > AI models on this device to see which optional models are present. Use **Download AI Models** in the Windows Start menu to install more. See [Windows installer](WINDOWS-INSTALLER.md).

## UI verification

Run the UI tests from the repository: `pnpm --filter web test:e2e`. With the local Python service running, `PW_REAL_AI=1` enables the real backend expansion test. On Windows PowerShell set `$env:PW_REAL_AI='1'` before running it. The six Edge tests cover the editor, local expansion, model settings, direct import, context tools, command search, panel toggles, and a 390 px workspace.

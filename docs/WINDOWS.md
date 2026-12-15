# Run DesignStudio on Windows

DesignStudio can run as a local Windows app window using Microsoft Edge app mode. It is not an installer or a separate native editor: it opens the same editor and starts your local Python AI service. You do not need Docker, a GPU, a subscription, or API keys to launch the editor. Some AI tools need model files or benefit from a GPU.

## First launch

1. Install Node.js 20+, pnpm 9, and uv if they are not present. uv can manage Python 3.11 for this project.
2. Open PowerShell at the project root and run:

   ```powershell
   .\scripts\windows\launch.ps1 -Setup
   ```

   If your PowerShell policy prevents running a downloaded script, use the checked-in launcher instead: `& '.\Open DesignStudio.cmd' -Setup`. The CMD launcher applies an execution-policy override only to its own PowerShell process.
3. Windows opens DesignStudio in Edge app mode (or your normal browser if Edge is unavailable). Keep the launcher console open while editing. Press **Ctrl+C** in that console when finished so both managed services shut down.
4. On later launches, double-click **Open DesignStudio.cmd**. No dependency installation runs unless you pass `-Setup`.

The first setup needs the internet for application dependencies. Model downloads are separate. In the editor, go to **AI Tools → AI models on this device**, or use the commands in [Self-hosted AI](SELF_HOSTED_AI.md). Only use model assets cleared for your use. Once dependencies and models are on disk, the existing AI pipelines can process your images locally with no paid API. No private image is needed for the launch check.

## Troubleshooting

- The editor uses `http://localhost:3000/editor/new` and the API binds to `http://127.0.0.1:8000`. Both services listen only on the current computer. The launcher refuses occupied ports rather than stopping other servers.
- To use alternate ports and a regular browser window:

  ```powershell
  & '.\Open DesignStudio.cmd' -WebPort 3100 -ApiPort 8100 -Browser
  ```

  Keep the same editor port and browser profile to see your existing drafts. Current designs are stored in the browser, and changing the port or browser changes the storage location.
- Diagnostic check (starts the services, verifies health, the editor page and the AI catalog, then stops without opening a browser):

  ```powershell
  & '.\Open DesignStudio.cmd' -Check
  ```

- Startup logs are in `.data\windows`. The default Windows launcher uses the inline Python backend; it does not start Redis, Docker, or Celery and does not replace development or production configurations.


# Windows release installer

**Install:** run dist/DesignStudio-Setup-x64.exe on supported x64 Windows 10/11. The installer is per-user, does not require admin privileges, includes a Start menu shortcut and uninstall entry, and offers an optional desktop shortcut. Do not disable SmartScreen. The installer is unsigned; before sharing give recipients its independently communicated SHA-256 from dist/DesignStudio-Setup-x64.sha256.txt.

**Model setup:** Open AI Tools > AI models on this device inside the Windows editor. Click Download beside a tool and wait for Ready offline. You can close the panel while a download finishes. The Windows app uses a local data folder, not the web model cache, and checks the shipped registry before installing weights. The Start menu and tray shortcuts also open the local manager. Internet is needed for the initial download, not for running the verified models. No paid API or account.

**Data:** local files and the app's separate Edge profile are at %LOCALAPPDATA%\DesignStudio\Data. That directory remains after app uninstall. No drafts are silently migrated from a browser or from the developer launcher. On PCs without Edge, the system browser and its storage are used.

**Build:** use the existing locked web dependencies and Python 3.11 virtual environment; from the project root run:

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\installer\build.ps1

The build uses NSIS 3.11 (SHA-256 checked), the Windows .NET Framework C# compiler, the x64 Node runtime on PATH, and the locked Python runtime from apps/api/.venv. The production client listens on loopback port 18418, its AI API listens on loopback port 18419, and the API rejects unexpected browser origins. As a Windows x64 installer it does not target Windows on ARM or 32-bit Windows. The startup service diagnostic accepts DesignStudio.exe --check and puts its result in the app data directory's logs/startup.txt. Large build trees are staged under the ignored .data directory.

The setup contains Node, Next.js and its runtime dependencies, Python and its worker dependencies, and bundled OSS license notices. Find package-specific Python notices in python/Lib/site-packages/*dist-info and JavaScript notices alongside their packages and in licenses/JavaScript. No private models, .env files, designs, or local photo-job files are packaged.


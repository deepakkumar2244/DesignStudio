@echo off
setlocal
set "DS_DATA=%LOCALAPPDATA%\DesignStudio\Data"
if defined DESIGNSTUDIO_DATA_DIR set "DS_DATA=%DESIGNSTUDIO_DATA_DIR%"
set "DS_MODEL_REGISTRY=%~dp0ai\models.registry.json"
set "DS_MODELS_DIR=%DS_DATA%\models"
set "PYTHONUTF8=1"

echo.
echo DesignStudio local AI model setup
echo There are no accounts, paid APIs, or photo uploads.
echo Downloaded weights are checked against the bundled registry before use.
echo.
echo [1] Starter: server subject cutout and face detection (about 5 MB)
echo [2] Quality: best cutout, LaMa object cleanup / expand, face detection (about 320 MB)
echo [3] Full: quality plus point selection, portrait depth and upscale (about 540 MB)
echo [4] List installed and optional models
echo [5] Exit
choice /C 12345 /N /M "Select 1-5: "
if errorlevel 5 exit /b 0
if errorlevel 4 goto list
if errorlevel 3 goto full
if errorlevel 2 goto quality
"%~dp0python\python.exe" -s -B "%~dp0scripts\download_models.py" --target server u2netp yunet-face
goto done
:quality
"%~dp0python\python.exe" -s -B "%~dp0scripts\download_models.py" --target server u2netp yunet-face birefnet-lite-fp32 lama
goto done
:full
"%~dp0python\python.exe" -s -B "%~dp0scripts\download_models.py" --target server u2netp yunet-face birefnet-lite-fp32 lama sam2.1-tiny depth-anything-v2-small realesr-general-x4v3
goto done
:list
"%~dp0python\python.exe" -s -B "%~dp0scripts\download_models.py" --target server --list
:done
if errorlevel 1 (
    echo.
    echo Some models were not downloaded. Read the error above and try again later.
) else (
    echo.
    echo If the editor was open, reopen AI Studio or reload the editor to refresh availability.
)
pause


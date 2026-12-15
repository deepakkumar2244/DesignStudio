"""Download verified model files into the installed app's local AI model store."""
from __future__ import annotations

import logging
import shutil
import threading
from urllib.error import HTTPError, URLError

from fastapi import APIRouter, HTTPException

from dsai import paths
from dsai.core import download
from dsai.core.registry import LicenseError, ModelEntry, ModelFile, is_downloaded, load_registry

router = APIRouter(prefix="/desktop/models")
_lock = threading.Lock()
_states: dict[str, dict] = {}
_log = logging.getLogger("uvicorn.error")
# Desktop tools use the Python CPU runtime. Experimental and browser-only assets
# aren't offered here, whether or not they appear in the shared web catalog.
SUPPORTED = (
    "u2netp", "yunet-face", "birefnet-lite-fp32", "lama",
    "sam2.1-tiny", "depth-anything-v2-small", "realesr-general-x4v3",
)


def _registry():
    return load_registry()


def _snapshot(model: ModelEntry) -> dict:
    total = sum(f.size for f in model.files_for("server"))
    state = _states.get(model.id)
    if state and state["state"] in {"downloading", "error"}:
        return dict(state)
    installed = is_downloaded(model, "server")
    return {
        "id": model.id,
        "state": "installed" if installed else "missing",
        "loaded": total if installed else 0,
        "total": total,
        "error": None,
    }


@router.get("")
def list_models():
    registry = _registry()
    with _lock:
        return [_snapshot(registry.get(model_id)) for model_id in SUPPORTED]


def _update(model_id, **changes):
    with _lock:
        _states[model_id].update(changes)


def _install(registry, model: ModelEntry):
    root = paths.models_dir()
    files = model.files_for("server")
    try:
        root.mkdir(parents=True, exist_ok=True)
        remaining = sum(f.size for f in files if not download.file_ok(f.local_path(root), f))
        if remaining > shutil.disk_usage(root).free:
            _update(model.id, state="error", error="Not enough disk space. Free up space and try again.")
            return
        offsets = {}
        count = 0
        for f in files:
            offsets[f.path] = count
            count += f.size

        def progress(f: ModelFile, done: int, total: int) -> None:
            # Leave 100% for the verified and atomically installed final file.
            _update(model.id, loaded=min(offsets[f.path] + done, count - 1))

        download.install(registry, model, ("server",), progress=progress, models_root=root)
        with _lock:
            _states.pop(model.id, None)
        return
    except HTTPError as exc:
        message = f"The model source returned HTTP {exc.code}. Try again later."
    except download.ChecksumError:
        message = "The downloaded file didn't match the expected size or checksum. No invalid file was installed. Retry."
    except (URLError, TimeoutError, ConnectionError):
        message = "Couldn't reach the model source. Check your connection and retry."
    except PermissionError:
        message = "DesignStudio couldn't write to its model folder. Check access and retry."
    except OSError:
        message = "The download could not finish. Check your connection and free disk space, then retry."
    except Exception:
        message = "Model setup failed. Restart DesignStudio and try again."
    _log.warning("Model %s: %s", model.id, message)
    _update(model.id, state="error", error=message)


@router.post("/{model_id}", status_code=202)
def start_download(model_id: str):
    if model_id not in SUPPORTED:
        raise HTTPException(404, "This model isn't available for the Windows editor.")
    registry = _registry()
    model = registry.get(model_id)
    try:
        registry.check_license(model)
    except LicenseError as exc:
        raise HTTPException(403, "This model's license is not approved for desktop setup.") from exc

    with _lock:
        state = _snapshot(model)
        if state["state"] in {"installed", "downloading"}:
            return state
        if any(s["state"] == "downloading" for s in _states.values()):
            raise HTTPException(409, "Let the current download finish, then try again.")
        state.update(state="downloading", loaded=0, error=None)
        _states[model.id] = state
        threading.Thread(target=_install, args=(registry, model), daemon=True).start()
        return dict(state)

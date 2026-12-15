"""Download registry models once into models/ and copy browser models to apps/web/public/models/.

Standard library only. Every file is checked against its sha256 before it is used; licenses are checked
before anything is downloaded.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import urllib.request
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from dsai import paths
from dsai.core.registry import ModelEntry, ModelFile, Registry, Target

CHUNK = 1 << 20
USER_AGENT = "designstudio-model-downloader/1.0"

OpenUrl = Callable[[str], BinaryIO]
Progress = Callable[[ModelFile, int, int], None]


class ChecksumError(ValueError):
    """A downloaded or existing file does not match the registry sha256."""


@dataclass(frozen=True)
class InstallReport:
    model_id: str
    downloaded: tuple[str, ...]
    reused: tuple[str, ...]
    copied_to_web: tuple[str, ...]


def default_open_url(url: str) -> BinaryIO:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    return urllib.request.urlopen(request, timeout=60)  # noqa: S310 - registry only allows https URLs


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def file_ok(path: Path, f: ModelFile) -> bool:
    return path.is_file() and path.stat().st_size == f.size and sha256_file(path) == f.sha256


def fetch(f: ModelFile, dest: Path, open_url: OpenUrl = default_open_url, progress: Progress | None = None) -> None:
    """Stream `f.url` into `dest`, verifying size and sha256. Nothing is left at `dest` on failure."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    digest = hashlib.sha256()
    done = 0
    try:
        with open_url(f.url) as src, part.open("wb") as out:
            for chunk in iter(lambda: src.read(CHUNK), b""):
                out.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                if done > f.size:
                    raise ChecksumError(f"{f.path}: server sent more than the expected {f.size} bytes")
                if progress:
                    progress(f, done, f.size)
        if done != f.size or digest.hexdigest() != f.sha256:
            raise ChecksumError(f"{f.path}: checksum mismatch (got {done} bytes, sha256 {digest.hexdigest()})")
        os.replace(part, dest)
    finally:
        part.unlink(missing_ok=True)


def _wanted_files(model: ModelEntry, targets: Iterable[Target]) -> list[ModelFile]:
    wanted = set(targets)
    return [f for f in model.files if wanted & set(f.targets)]


def install(
    registry: Registry,
    model: ModelEntry,
    targets: Iterable[Target] = ("web", "server"),
    *,
    allow_unverified: bool = False,
    open_url: OpenUrl = default_open_url,
    progress: Progress | None = None,
    models_root: Path | None = None,
    web_root: Path | None = None,
) -> InstallReport:
    """Make the model available for `targets`. models/ is the single download store; web copies come from it."""
    registry.check_license(model, allow_unverified=allow_unverified)
    store = models_root or paths.models_dir()
    web = web_root or paths.web_models_dir()
    targets = tuple(targets)
    downloaded: list[str] = []
    reused: list[str] = []
    copied: list[str] = []
    for f in _wanted_files(model, targets):
        local = f.local_path(store)
        if file_ok(local, f):
            reused.append(f.path)
        else:
            fetch(f, local, open_url, progress)
            downloaded.append(f.path)
        if "web" in targets and "web" in f.targets:
            web_copy = f.local_path(web)
            if not (web_copy.is_file() and web_copy.stat().st_size == f.size and sha256_file(web_copy) == f.sha256):
                web_copy.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(local, web_copy)
                copied.append(f.path)
    return InstallReport(model.id, tuple(downloaded), tuple(reused), tuple(copied))


def remove(model: ModelEntry, targets: Iterable[Target], *, models_root: Path | None = None, web_root: Path | None = None) -> list[Path]:
    """Delete the model's files for `targets`. Returns the deleted paths."""
    removed: list[Path] = []
    roots = {"server": models_root or paths.models_dir(), "web": web_root or paths.web_models_dir()}
    for target in targets:
        for f in model.files_for(target):
            p = f.local_path(roots[target])
            if p.is_file():
                p.unlink()
                removed.append(p)
    return removed


def verify(model: ModelEntry, target: Target, root: Path | None = None) -> dict[str, bool]:
    """Full sha256 check of every file the target needs."""
    base = root or (paths.models_dir() if target == "server" else paths.web_models_dir())
    return {f.path: file_ok(f.local_path(base), f) for f in model.files_for(target)}

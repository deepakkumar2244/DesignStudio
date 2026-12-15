"""Model registry (ai/models.registry.json): load, validate, license checks, download status.

Standard library only, so scripts/download_models.py runs with a plain Python install.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from dsai import paths

Target = Literal["web", "server"]
TARGETS: tuple[Target, ...] = ("web", "server")
RUNTIMES = frozenset({"onnx", "opencv-dnn", "mediapipe-web", "torch", "data", "wasm-lib", "openvino", "gguf"})
LICENSE_STATUSES = frozenset({"verified", "check"})
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


class RegistryError(ValueError):
    """The registry file is malformed."""


class LicenseError(ValueError):
    """A model's license is banned, not allowed, or not verified yet."""


@dataclass(frozen=True)
class ModelFile:
    path: str
    url: str
    sha256: str
    size: int
    targets: tuple[Target, ...]

    def local_path(self, root: Path) -> Path:
        return root / Path(self.path)


@dataclass(frozen=True)
class ModelEntry:
    id: str
    name: str
    tasks: tuple[str, ...]
    features: tuple[str, ...]
    tier: int
    runtime: str
    targets: tuple[Target, ...]
    license: str
    license_status: str
    license_url: str
    homepage: str
    files: tuple[ModelFile, ...]
    notes: str = ""

    @property
    def size(self) -> int:
        return sum(f.size for f in self.files)

    def files_for(self, target: Target) -> tuple[ModelFile, ...]:
        return tuple(f for f in self.files if target in f.targets)


@dataclass(frozen=True)
class BannedModel:
    pattern: str
    reason: str


@dataclass(frozen=True)
class Registry:
    version: int
    allowed_licenses: frozenset[str]
    banned: tuple[BannedModel, ...]
    models: tuple[ModelEntry, ...] = field(default_factory=tuple)

    def get(self, model_id: str) -> ModelEntry:
        for model in self.models:
            if model.id == model_id:
                return model
        raise KeyError(f"Unknown model id: {model_id}")

    def banned_reason(self, text: str) -> str | None:
        """Reason a model name/id/url is banned, or None."""
        low = text.lower()
        for ban in self.banned:
            if ban.pattern.lower() in low:
                return ban.reason
        return None

    def check_license(self, model: ModelEntry, *, allow_unverified: bool = False) -> None:
        """Raise LicenseError unless the model may be downloaded and used."""
        for text in (model.id, model.name, *(f.url for f in model.files)):
            reason = self.banned_reason(text)
            if reason:
                raise LicenseError(f"{model.id}: banned ({reason})")
        if model.license not in self.allowed_licenses:
            raise LicenseError(f"{model.id}: license {model.license!r} is not in allowedLicenses")
        if model.license_status != "verified" and not allow_unverified:
            raise LicenseError(f"{model.id}: license is not verified yet (licenseStatus={model.license_status!r}); ask the owner")


def _req(obj: dict[str, Any], key: str, kind: type, where: str) -> Any:
    if key not in obj:
        raise RegistryError(f"{where}: missing {key!r}")
    value = obj[key]
    if kind is int and isinstance(value, bool):
        raise RegistryError(f"{where}: {key!r} must be int")
    if not isinstance(value, kind):
        raise RegistryError(f"{where}: {key!r} must be {kind.__name__}")
    return value


def _targets(value: Any, where: str) -> tuple[Target, ...]:
    if not isinstance(value, list) or not value or any(t not in TARGETS for t in value):
        raise RegistryError(f"{where}: targets must be a non-empty list of {TARGETS}")
    return tuple(value)


def _parse_file(raw: Any, model_targets: tuple[Target, ...], where: str) -> ModelFile:
    if not isinstance(raw, dict):
        raise RegistryError(f"{where}: file must be an object")
    path = _req(raw, "path", str, where)
    if path.startswith(("/", "\\")) or ".." in Path(path).parts or ":" in path:
        raise RegistryError(f"{where}: path {path!r} must be relative and stay inside the models folder")
    url = _req(raw, "url", str, where)
    if not url.startswith("https://"):
        raise RegistryError(f"{where}: url must use https")
    sha = _req(raw, "sha256", str, where)
    if not _SHA256.match(sha):
        raise RegistryError(f"{where}: sha256 must be 64 lowercase hex characters")
    size = _req(raw, "size", int, where)
    if size <= 0:
        raise RegistryError(f"{where}: size must be positive")
    targets = _targets(raw["targets"], where) if "targets" in raw else model_targets
    if not set(targets) <= set(model_targets):
        raise RegistryError(f"{where}: file targets must be a subset of the model targets")
    return ModelFile(path=path, url=url, sha256=sha, size=size, targets=targets)


def _parse_model(raw: Any, index: int) -> ModelEntry:
    where = f"models[{index}]"
    if not isinstance(raw, dict):
        raise RegistryError(f"{where}: must be an object")
    model_id = _req(raw, "id", str, where)
    where = f"model {model_id!r}"
    runtime = _req(raw, "runtime", str, where)
    if runtime not in RUNTIMES:
        raise RegistryError(f"{where}: unknown runtime {runtime!r}")
    status = _req(raw, "licenseStatus", str, where)
    if status not in LICENSE_STATUSES:
        raise RegistryError(f"{where}: licenseStatus must be one of {sorted(LICENSE_STATUSES)}")
    tier = _req(raw, "tier", int, where)
    if tier not in (0, 1, 2):
        raise RegistryError(f"{where}: tier must be 0, 1 or 2")
    targets = _targets(raw.get("targets"), where)
    files_raw = _req(raw, "files", list, where)
    if not files_raw:
        raise RegistryError(f"{where}: needs at least one file")
    files = tuple(_parse_file(f, targets, f"{where} files[{i}]") for i, f in enumerate(files_raw))
    return ModelEntry(
        id=model_id,
        name=_req(raw, "name", str, where),
        tasks=tuple(_req(raw, "tasks", list, where)),
        features=tuple(raw.get("features", [])),
        tier=tier,
        runtime=runtime,
        targets=targets,
        license=_req(raw, "license", str, where),
        license_status=status,
        license_url=_req(raw, "licenseUrl", str, where),
        homepage=_req(raw, "homepage", str, where),
        files=files,
        notes=str(raw.get("notes", "")),
    )


def parse_registry(data: Any) -> Registry:
    if not isinstance(data, dict):
        raise RegistryError("registry must be a JSON object")
    models = tuple(_parse_model(m, i) for i, m in enumerate(_req(data, "models", list, "registry")))
    ids = [m.id for m in models]
    if len(ids) != len(set(ids)):
        raise RegistryError("duplicate model ids")
    all_paths = [f.path for m in models for f in m.files]
    if len(all_paths) != len(set(all_paths)):
        raise RegistryError("two models use the same file path")
    banned = tuple(
        BannedModel(pattern=_req(b, "pattern", str, "bannedModels"), reason=_req(b, "reason", str, "bannedModels"))
        for b in _req(data, "bannedModels", list, "registry")
    )
    return Registry(
        version=_req(data, "version", int, "registry"),
        allowed_licenses=frozenset(_req(data, "allowedLicenses", list, "registry")),
        banned=banned,
        models=models,
    )


def load_registry(path: Path | None = None) -> Registry:
    file = path or paths.registry_path()
    with file.open(encoding="utf-8") as fh:
        return parse_registry(json.load(fh))


def target_root(target: Target) -> Path:
    return paths.models_dir() if target == "server" else paths.web_models_dir()


def is_downloaded(model: ModelEntry, target: Target, root: Path | None = None) -> bool:
    """True when every file this target needs exists with the expected size (cheap check, no hashing)."""
    base = root or target_root(target)
    files = model.files_for(target)
    if not files:
        return False
    for f in files:
        local = f.local_path(base)
        if not local.is_file() or local.stat().st_size != f.size:
            return False
    return True

from __future__ import annotations

import copy
import hashlib
import io
import json
from pathlib import Path
from typing import Any

import pytest

from dsai.core import download
from dsai.core.registry import LicenseError, RegistryError, is_downloaded, load_registry, parse_registry
from dsai.paths import registry_path


def raw_registry() -> dict[str, Any]:
    return json.loads(registry_path().read_text(encoding="utf-8"))


def test_real_registry_is_valid_and_commercial_safe() -> None:
    reg = load_registry()
    assert len(reg.models) >= 10
    for m in reg.models:
        assert m.license in reg.allowed_licenses, m.id
        assert reg.banned_reason(m.id) is None, m.id
        if m.license_status == "verified":
            reg.check_license(m)


def test_existing_face_models_are_registered() -> None:
    reg = load_registry()
    for model_id in ("yunet-face", "mediapipe-face-landmarker", "mediapipe-selfie-multiclass", "mediapipe-canonical-face"):
        reg.get(model_id)


def test_unverified_license_needs_explicit_approval() -> None:
    reg = load_registry()
    selfie = reg.get("mediapipe-selfie-multiclass")
    with pytest.raises(LicenseError, match="not verified"):
        reg.check_license(selfie)
    reg.check_license(selfie, allow_unverified=True)


@pytest.mark.parametrize(
    ("field", "value", "message"),
    [
        ("license", "CC-BY-NC-4.0", "not in allowedLicenses"),
        ("license", "AGPL-3.0", "not in allowedLicenses"),
        ("id", "rmbg-2.0", "banned"),
        ("name", "CodeFormer v0.1", "banned"),
    ],
)
def test_banned_and_non_commercial_models_are_refused(field: str, value: str, message: str) -> None:
    data = raw_registry()
    data["models"][0][field] = value
    reg = parse_registry(data)
    with pytest.raises(LicenseError, match=message):
        reg.check_license(reg.models[0], allow_unverified=True)


@pytest.mark.parametrize(
    ("mutate", "message"),
    [
        (lambda m: m["files"][0].__setitem__("path", "../escape.onnx"), "relative"),
        (lambda m: m["files"][0].__setitem__("url", "http://insecure"), "https"),
        (lambda m: m["files"][0].__setitem__("sha256", "abc"), "sha256"),
        (lambda m: m.__setitem__("runtime", "magic"), "runtime"),
        (lambda m: m.__setitem__("tier", 5), "tier"),
    ],
)
def test_malformed_entries_are_rejected(mutate: Any, message: str) -> None:
    data = raw_registry()
    mutate(data["models"][0])
    with pytest.raises(RegistryError, match=message):
        parse_registry(data)


def test_duplicate_ids_rejected() -> None:
    data = raw_registry()
    data["models"].append(copy.deepcopy(data["models"][0]))
    with pytest.raises(RegistryError, match="duplicate"):
        parse_registry(data)


def _fake_registry(payload: bytes, license_: str = "MIT", status: str = "verified") -> dict[str, Any]:
    return {
        "version": 1,
        "allowedLicenses": ["MIT"],
        "bannedModels": [{"pattern": "rmbg", "reason": "non-commercial"}],
        "models": [
            {
                "id": "tiny",
                "name": "Tiny test model",
                "tasks": ["test"],
                "tier": 1,
                "runtime": "onnx",
                "targets": ["web", "server"],
                "license": license_,
                "licenseStatus": status,
                "licenseUrl": "https://example.com/license",
                "homepage": "https://example.com",
                "files": [
                    {"path": "tiny/a.onnx", "url": "https://example.com/a.onnx", "sha256": hashlib.sha256(payload).hexdigest(), "size": len(payload)},
                    {"path": "tiny/server_only.bin", "url": "https://example.com/s.bin", "sha256": hashlib.sha256(payload).hexdigest(), "size": len(payload), "targets": ["server"]},
                ],
            }
        ],
    }


def test_install_downloads_verifies_and_copies_web_files(tmp_path: Path) -> None:
    payload = b"model-bytes" * 1000
    reg = parse_registry(_fake_registry(payload))
    model = reg.models[0]
    calls: list[str] = []

    def opener(url: str) -> io.BytesIO:
        calls.append(url)
        return io.BytesIO(payload)

    store, web = tmp_path / "models", tmp_path / "web"
    report = download.install(reg, model, open_url=opener, models_root=store, web_root=web)
    assert set(report.downloaded) == {"tiny/a.onnx", "tiny/server_only.bin"}
    assert report.copied_to_web == ("tiny/a.onnx",)
    assert (web / "tiny" / "a.onnx").read_bytes() == payload
    assert not (web / "tiny" / "server_only.bin").exists()
    assert is_downloaded(model, "server", store) and is_downloaded(model, "web", web)

    again = download.install(reg, model, open_url=opener, models_root=store, web_root=web)
    assert again.downloaded == () and len(calls) == 2  # nothing fetched twice

    removed = download.remove(model, ["web"], models_root=store, web_root=web)
    assert removed == [web / "tiny" / "a.onnx"]


def test_checksum_mismatch_leaves_no_file(tmp_path: Path) -> None:
    reg = parse_registry(_fake_registry(b"expected"))
    with pytest.raises(download.ChecksumError):
        download.install(reg, reg.models[0], ["server"], open_url=lambda _u: io.BytesIO(b"tampered"), models_root=tmp_path, web_root=tmp_path / "w")
    assert not any(p.is_file() for p in tmp_path.rglob("*"))


def test_install_refuses_bad_license_before_downloading(tmp_path: Path) -> None:
    reg = parse_registry(_fake_registry(b"x", license_="CC-BY-NC-4.0"))

    def opener(_url: str) -> io.BytesIO:
        raise AssertionError("must not download")

    with pytest.raises(LicenseError):
        download.install(reg, reg.models[0], open_url=opener, models_root=tmp_path, web_root=tmp_path)

#!/usr/bin/env python3
"""Download the self-hosted AI models listed in ai/models.registry.json.

Runs with plain Python 3.11+ (standard library only). Models are downloaded once into models/ and
browser models are copied to apps/web/public/models/. Banned or unverified licenses are refused.

Examples:
    python scripts/download_models.py --list
    python scripts/download_models.py u2netp lama
    python scripts/download_models.py --all --target server
    python scripts/download_models.py --verify
    python scripts/download_models.py --remove depth-anything-v2-small
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "workers" / "ai"))

from dsai.core import download  # noqa: E402
from dsai.core.registry import LicenseError, ModelFile, Target, is_downloaded, load_registry  # noqa: E402


def _mb(size: int) -> str:
    return f"{size / 1_000_000:.1f} MB"


def _progress(f: ModelFile, done: int, total: int) -> None:
    pct = done * 100 // total if total else 100
    sys.stdout.write(f"\r  {f.path}: {_mb(done)} / {_mb(total)} ({pct}%)")
    if done >= total:
        sys.stdout.write("\n")
    sys.stdout.flush()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ids", nargs="*", help="model ids from the registry")
    parser.add_argument("--all", action="store_true", help="every model with a verified license")
    parser.add_argument("--list", action="store_true", help="show models, licenses and what is downloaded")
    parser.add_argument("--verify", action="store_true", help="sha256-check downloaded files")
    parser.add_argument("--remove", action="store_true", help="delete the given models")
    parser.add_argument("--target", choices=["web", "server", "both"], default="both")
    parser.add_argument("--allow-unverified", action="store_true", help="also allow licenseStatus=check (owner approved)")
    args = parser.parse_args(argv)

    registry = load_registry()
    targets: tuple[Target, ...] = ("web", "server") if args.target == "both" else (args.target,)

    if args.list or not (args.ids or args.all or args.verify):
        print(f"{'id':28} {'tier':4} {'size':>10}  {'license':14} {'status':8} {'targets':12} downloaded")
        for m in registry.models:
            have = ",".join(t for t in m.targets if is_downloaded(m, t)) or "-"
            print(f"{m.id:28} {m.tier:<4} {_mb(m.size):>10}  {m.license:14} {m.license_status:8} {','.join(m.targets):12} {have}")
        return 0

    selected = list(registry.models) if (args.all or (args.verify and not args.ids)) else []
    for model_id in args.ids:
        try:
            selected.append(registry.get(model_id))
        except KeyError:
            print(f"error: unknown model id {model_id!r}", file=sys.stderr)
            return 2

    if args.verify:
        bad = 0
        for m in selected:
            for t in m.targets:
                if t not in targets or not is_downloaded(m, t):
                    continue
                for path, ok in download.verify(m, t).items():
                    print(f"{'OK ' if ok else 'BAD'} [{t}] {path}")
                    bad += not ok
        return 1 if bad else 0

    if args.remove:
        for m in selected:
            for p in download.remove(m, targets):
                print(f"deleted {p}")
        return 0

    failed = 0
    for m in selected:
        if args.all and m.license_status != "verified" and not args.allow_unverified:
            print(f"skip {m.id}: license not verified yet ({m.license}, see {m.license_url})")
            continue
        print(f"{m.id} ({m.license}, {_mb(m.size)})")
        try:
            report = download.install(registry, m, targets, allow_unverified=args.allow_unverified, progress=_progress)
        except LicenseError as exc:
            print(f"  refused: {exc}", file=sys.stderr)
            failed += 1
            continue
        except (OSError, download.ChecksumError) as exc:
            print(f"  failed: {exc}", file=sys.stderr)
            failed += 1
            continue
        for p in report.reused:
            print(f"  already present: {p}")
        for p in report.copied_to_web:
            print(f"  copied for the browser: {p}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())

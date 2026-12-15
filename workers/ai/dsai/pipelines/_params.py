"""Small, strict readers for the JSON params a pipeline receives from the browser."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any


def num(params: Mapping[str, Any], key: str, default: float, lo: float, hi: float) -> float:
    value = params.get(key, default)
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise ValueError(f"{key} must be a number")
    return float(min(max(float(value), lo), hi))


def flag(params: Mapping[str, Any], key: str, default: bool) -> bool:
    value = params.get(key, default)
    if not isinstance(value, bool):
        raise ValueError(f"{key} must be true or false")
    return value


def choice(params: Mapping[str, Any], key: str, default: str, allowed: tuple[str, ...]) -> str:
    value = params.get(key, default)
    if not isinstance(value, str) or value not in allowed:
        raise ValueError(f"{key} must be one of: {', '.join(allowed)}")
    return value


def text(params: Mapping[str, Any], key: str, default: str, max_len: int = 64) -> str:
    value = params.get(key, default)
    if not isinstance(value, str) or len(value) > max_len:
        raise ValueError(f"{key} must be a short text")
    return value

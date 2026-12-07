"""Adapter between the native hint bundle and the configurable recognition engine."""
from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path
from typing import Any

from .native_hints import hints_for_snapshot

FIELD = "nativeDesignHints"


def validate_hints(data: Any) -> dict[str, Any] | None:
    """Accept only a well-formed hint file; never let a partial file reach the engine."""
    if not isinstance(data, dict) or data.get("schemaVersion") != "1.0":
        return None
    if not isinstance(data.get("hints"), list) or not isinstance(data.get("policy"), dict):
        return None
    return data


def load_hints(path: str | Path) -> dict[str, Any] | None:
    """Read native-design-hints.json from a job directory, tolerating absence/corruption."""
    target = Path(path)
    if not target.is_file():
        return None
    try:
        return validate_hints(json.loads(target.read_text(encoding="utf-8")))
    except (OSError, ValueError, UnicodeDecodeError):
        return None


def inject_native_hints(snapshot: dict[str, Any], hints: dict[str, Any] | None) -> dict[str, Any]:
    """Return a snapshot with native hints attached.

    No hints means no new field, so existing snapshot hashes and published plans stay
    byte-for-byte identical when the optional input is absent.
    """
    result = deepcopy(snapshot)
    checked = validate_hints(hints)
    if checked is not None:
        result[FIELD] = hints_for_snapshot(checked)
    return result

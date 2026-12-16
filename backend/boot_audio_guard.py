"""Durable ownership of the mute held across Houston process startup."""

from __future__ import annotations

from copy import deepcopy
import json
import os
from pathlib import Path
from time import time
from typing import Any, Mapping

from models.objects.base.route_contract import normalise_virtual_route, normalise_physical_order


BOOT_AUDIO_GUARD_FILENAME = "boot-audio-guard.json"
BOOT_AUDIO_GUARD_SCHEMA_VERSION = 1


def boot_audio_guard_path(data_root: str | Path) -> Path:
    return Path(data_root).expanduser().resolve() / "run" / "houston" / BOOT_AUDIO_GUARD_FILENAME


def load_boot_audio_guard(data_root: str | Path) -> dict[str, Any] | None:
    """Return an acknowledged active guard, ignoring stale partial writes."""

    path = boot_audio_guard_path(data_root)
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    if payload.get("schemaVersion") != BOOT_AUDIO_GUARD_SCHEMA_VERSION:
        return None
    if payload.get("active") is not True or payload.get("acknowledged") is not True:
        return None
    target = payload.get("target")
    applied = payload.get("applied")
    if not isinstance(target, dict) or not isinstance(applied, dict):
        return None
    try:
        target_iov = int(target["routeIov"])
        target_slots = int(target["routeSlots"])
        target_misc = int(target["routeMisc"])
        applied_iov = int(applied["routeIov"])
        applied_slots = int(applied["routeSlots"])
        applied_misc = int(applied["routeMisc"])
        target_virtual = normalise_virtual_route(target.get("virtualRoute"))
        applied_virtual = normalise_virtual_route(applied.get("virtualRoute"))
        target_order = normalise_physical_order(target.get("physicalOrder"))
        applied_order = normalise_physical_order(applied.get("physicalOrder"))
    except (KeyError, TypeError, ValueError):
        return None
    if (applied_iov, applied_slots, applied_misc) != (
        target_iov,
        target_slots,
        target_misc | 0x01,
    ):
        return None
    if target_virtual != applied_virtual or target_order != applied_order:
        return None
    return deepcopy(payload)


def boot_audio_guard_active(data_root: str | Path) -> bool:
    return load_boot_audio_guard(data_root) is not None


def write_boot_audio_guard(
    data_root: str | Path,
    *,
    target: Mapping[str, Any],
    applied: Mapping[str, Any],
) -> dict[str, Any]:
    """Atomically publish a firmware-acknowledged boot mute handoff."""

    path = boot_audio_guard_path(data_root)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schemaVersion": BOOT_AUDIO_GUARD_SCHEMA_VERSION,
        "active": True,
        "acknowledged": True,
        "createdAt": time(),
        "target": dict(target),
        "applied": dict(applied),
    }
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        temporary.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        temporary.chmod(0o600)
        os.replace(temporary, path)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass
    return deepcopy(payload)


def release_boot_audio_guard(data_root: str | Path) -> bool:
    """Release only the cross-process marker; scene activation owns hardware."""

    path = boot_audio_guard_path(data_root)
    try:
        path.unlink()
    except FileNotFoundError:
        return False
    return True

"""Back up and migrate stored preset identity colours to the magenta default."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import tempfile

from models.objects.base.color import normalise_hex_color


def migrate_payload(value: object, *, preset: bool = False) -> bool:
    changed = False
    if isinstance(value, list):
        for child in value:
            changed = migrate_payload(child, preset=preset) or changed
    elif isinstance(value, dict):
        is_preset = preset or str(value.get("type", "")).lower() == "preset"
        if is_preset:
            for source in (value, value.get("metadata")):
                if isinstance(source, dict) and "color" in source and normalise_hex_color(source["color"]) == "#826AED":
                    source["color"] = "#FF00FF"
                    changed = True
        for key, child in value.items():
            if isinstance(child, (dict, list)):
                changed = migrate_payload(child, preset=key == "presets") or changed
    return changed


def migrate_preset_colors(root: Path) -> dict:
    root = Path(root).resolve()
    backup_root = root / "state/migrations/preset-magenta-v1/backups"
    changed, errors = [], []
    for folder in ("presets", "songs", "setlists", "objects/preset"):
        for path in sorted((root / folder).rglob("*.json")):
            if path.is_symlink() or not path.resolve().is_relative_to(root):
                continue
            temporary = None
            try:
                payload = json.loads(path.read_text())
                if not migrate_payload(payload, preset=path.name == "preset.json"):
                    continue
                relative = path.relative_to(root)
                backup = backup_root / relative
                backup.parent.mkdir(parents=True, exist_ok=True)
                if not backup.exists():
                    shutil.copy2(path, backup)
                with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as handle:
                    temporary = Path(handle.name)
                    json.dump(payload, handle, indent=4)
                    handle.write("\n")
                    handle.flush()
                    os.fsync(handle.fileno())
                shutil.copymode(path, temporary)
                os.replace(temporary, path)
                changed.append(str(relative))
            except (OSError, ValueError, TypeError) as exc:
                errors.append({"path": str(path), "error": str(exc)})
            finally:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
    return {"changed": changed, "errors": errors, "backupRoot": str(backup_root)}

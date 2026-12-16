"""Complete routes in older preset exports without changing their sound data."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import tempfile

from models.objects.base._route_common import AUDIO_ROUTE_FIELDS, AudioRouteObject
from models.objects.preset import Preset


def migrate_preset_routes(root: Path) -> dict:
    root = Path(root).resolve()
    backup_root = root / "state/migrations/preset-routes-v1/backups"
    changed, errors = [], []
    for folder in ("presets", "objects/preset"):
        for path in sorted((root / folder).rglob("*.json")):
            if path.is_symlink() or not path.resolve().is_relative_to(root):
                continue
            temporary = None
            try:
                payload = json.loads(path.read_text())
                if not isinstance(payload, dict) or (
                    path.name != "preset.json" and str(payload.get("type", "")).lower() != "preset"
                ):
                    continue
                # Portable exports can still contain their source device path.
                preset = Preset.from_dict({**payload, "path": str(path)})
                stored = AudioRouteObject.state_from_sources(
                    preset.firm_data,
                    preset._route_state_from_dependency_paths(),
                    preset._embedded_route_payload(),
                    require_complete=False,
                )
                if all(field in stored for field in AUDIO_ROUTE_FIELDS):
                    continue
                resolved = preset.merge()["route_state"]
                payload.update({field: resolved[field] for field in AUDIO_ROUTE_FIELDS})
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
            except (OSError, ValueError, TypeError, KeyError) as exc:
                errors.append({"path": str(path), "error": str(exc)})
            finally:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
    return {"changed": changed, "errors": errors, "backupRoot": str(backup_root)}

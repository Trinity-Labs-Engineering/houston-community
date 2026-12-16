"""Offline OpenMIDI catalogue with user-owned edits and contribution exports.

The checked-out OpenMIDI dataset is read-only. Favourites, display names and
additions live in Houston's data directory, so updating the submodule cannot
erase them. OpenMIDI's compiled JSON is used at runtime to avoid requiring a
YAML parser on Artemis devices and build hosts.
"""

from __future__ import annotations

from copy import deepcopy
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import threading
from typing import Any
from uuid import uuid4

from models.objects.base.lib.real_library import _write_json


_LOCK = threading.RLock()


def _text(value: Any) -> str:
    return str(value if value is not None else "").strip()


def _integer(value: Any) -> int | None:
    try:
        return int(_text(value))
    except (ValueError, TypeError):
        return None


def _metadata_text(value: Any) -> str:
    """Normalise OpenMIDI's historical mixture of scalar metadata shapes."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, dict):
        preferred = value.get("description", value.get("instructions"))
        return _metadata_text(preferred) if preferred is not None else json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return ", ".join(filter(None, (_metadata_text(item) for item in value)))
    return _text(value)


def dataset_root() -> Path:
    return Path(os.environ.get("HOUSTON_MIDI_LIBRARY_ROOT", str(Path(__file__).resolve().parents[2] / "midi-library"))).expanduser().resolve()


def _id(*parts: str) -> str:
    return hashlib.sha256("\0".join(parts).encode("utf-8")).hexdigest()[:24]


def _cc_function(source: Any, device_id: str, occurrence: dict[str, int]) -> dict[str, Any] | None:
    if not isinstance(source, dict):
        return None
    row = {str(key): value for key, value in source.items()}
    name = _text(row.get("name")) or "Unnamed function"
    raw_controller = _integer(row.get("value"))
    raw_minimum = _integer(row.get("min", 0))
    raw_maximum = _integer(row.get("max", 127))
    supported = (
        raw_controller is not None and 0 <= raw_controller <= 127
        and raw_minimum is not None and raw_maximum is not None
        and 0 <= raw_minimum <= raw_maximum <= 127
    )
    minimum = raw_minimum if raw_minimum is not None and 0 <= raw_minimum <= 127 else 0
    maximum = raw_maximum if raw_maximum is not None and minimum <= raw_maximum <= 127 else 127
    identity = _id(device_id, "cc", name, _text(row.get("value")))
    duplicate = occurrence.get(identity, 0)
    occurrence[identity] = duplicate + 1
    mapping_type = _text(row.get("type"))
    function: dict[str, Any] = {
        "id": f"{identity}-{duplicate}",
        "type": "cc",
        "name": name,
        "displayName": name,
        "min": minimum,
        "max": maximum,
        "description": _metadata_text(row.get("description")),
        "section": mapping_type.title() if mapping_type else "CC",
        "usage": "",
        "supported": supported,
        "mappingType": mapping_type,
        "raw": deepcopy(row),
    }
    if raw_controller is not None:
        function["controller"] = raw_controller
    return function


def _device_metadata(source: dict[str, Any]) -> dict[str, Any]:
    channel = source.get("midi_channel")
    channel_instructions = _metadata_text(channel.get("instructions")) if isinstance(channel, dict) else _metadata_text(channel)
    pc = source.get("pc")
    pc_description = _metadata_text(pc.get("description")) if isinstance(pc, dict) else _metadata_text(pc)
    midi_in = source.get("midi_in")
    if midi_in in (None, "", []):
        midi_in = source.get("midi_inputs")
    midi_thru = source.get("midi_thru")
    if midi_thru in (None, "", []):
        midi_thru = source.get("midi-thru")
    return {
        "deviceType": _metadata_text(source.get("device_type")),
        "midiIn": _metadata_text(midi_in),
        "midiThru": _metadata_text(midi_thru),
        "midiClock": _metadata_text(source.get("midi_clock")),
        "phantomPower": _metadata_text(source.get("phantom_power")),
        "channelInstructions": channel_instructions,
        "programChangeDescription": pc_description,
        "midiMapping": _metadata_text(source.get("midi_mapping")),
        "instructions": _metadata_text(source.get("instructions")),
        "description": _metadata_text(source.get("description")),
        "url": _metadata_text(source.get("url")),
    }


@lru_cache(maxsize=4)
def _catalogue(root_text: str, signature: tuple[tuple[str, int, int], ...]) -> dict[str, dict[str, Any]]:
    root = Path(root_text)
    try:
        with (root / "data" / "mapping.json").open(encoding="utf-8") as stream:
            mapping = json.load(stream)
        with (root / "data" / "all.json").open(encoding="utf-8") as stream:
            compiled = json.load(stream)
    except (json.JSONDecodeError, OSError) as error:
        raise ValueError("OpenMIDI catalogue is invalid; restore src/midi-library.") from error
    if not isinstance(mapping, dict) or not isinstance(mapping.get("brands"), list) or not isinstance(compiled, dict):
        raise ValueError("OpenMIDI catalogue is invalid; mapping.json and all.json have unexpected shapes.")

    catalogue: dict[str, dict[str, Any]] = {}
    occurrences: dict[str, int] = {}
    for brand in mapping["brands"]:
        if not isinstance(brand, dict) or not isinstance(brand.get("models"), list):
            continue
        brand_key = _text(brand.get("value"))
        manufacturer = _text(brand.get("name")) or brand_key
        brand_devices = compiled.get(brand_key, {})
        if not isinstance(brand_devices, dict):
            continue
        for model in brand["models"]:
            if not isinstance(model, dict):
                continue
            model_key = _text(model.get("value"))
            name = _text(model.get("name")) or model_key
            source = brand_devices.get(model_key)
            if not isinstance(source, dict):
                continue
            device_id = "openmidi-" + _id(brand_key, model_key)
            entries = source.get("cc") or []
            functions = [
                function for entry in entries
                if (function := _cc_function(entry, device_id, occurrences)) is not None
            ] if isinstance(entries, list) else []
            catalogue[device_id] = {
                "id": device_id,
                "manufacturer": manufacturer,
                "name": name,
                "functions": functions,
                "favourite": False,
                "source": "openmidi",
                "sourcePath": f"data/brands/{brand_key}/{model_key}.yaml",
                # Preserve old links/favourites when the display names match.
                "legacyIds": ["guide-" + _id(manufacturer, name)],
                **_device_metadata(source),
            }
    if not catalogue:
        raise ValueError("OpenMIDI catalogue is invalid; no mapped devices were found.")
    return catalogue


class MidiLibrarian:
    def __init__(self, data_root: str | Path, source_root: str | Path | None = None) -> None:
        self.root = Path(data_root).resolve() / "midi" / "library"
        self.source_root = Path(source_root).resolve() if source_root else dataset_root()
        self.overlay_path = self.root / "user-library.json"

    def _upstream(self) -> dict[str, dict[str, Any]]:
        paths = [self.source_root / "data" / name for name in ("mapping.json", "all.json")]
        if not all(path.is_file() for path in paths):
            raise ValueError("OpenMIDI catalogue is missing. Initialise src/midi-library or set HOUSTON_MIDI_LIBRARY_ROOT.")
        signature = tuple((path.relative_to(self.source_root).as_posix(), path.stat().st_mtime_ns, path.stat().st_size) for path in paths)
        return _catalogue(str(self.source_root), signature)

    def _overlay(self) -> dict[str, Any]:
        try:
            with self.overlay_path.open(encoding="utf-8") as stream:
                value = json.load(stream)
        except FileNotFoundError:
            return {"schema_version": "1.0", "devices": {}}
        if not isinstance(value, dict) or not isinstance(value.get("devices"), dict):
            raise ValueError("The local MIDI library is invalid; restore user-library.json before saving edits.")
        return value

    @staticmethod
    def _canonical_id(device_id: str, upstream: dict[str, dict[str, Any]]) -> str:
        if device_id in upstream:
            return device_id
        return next((key for key, device in upstream.items() if device_id in device.get("legacyIds", [])), device_id)

    @staticmethod
    def _local(device_id: str, base: dict[str, Any] | None, overlay: dict[str, Any]) -> dict[str, Any]:
        local: dict[str, Any] = {}
        if base:
            for legacy_id in base.get("legacyIds", []):
                if isinstance(overlay["devices"].get(legacy_id), dict):
                    local.update(overlay["devices"][legacy_id])
        if isinstance(overlay["devices"].get(device_id), dict):
            local.update(overlay["devices"][device_id])
        return local

    def _get(self, device_id: str, upstream: dict[str, Any], overlay: dict[str, Any]) -> dict[str, Any]:
        device_id = self._canonical_id(device_id, upstream)
        base = upstream.get(device_id)
        local = self._local(device_id, base, overlay)
        if base is None and not local.get("local"):
            raise ValueError("MIDI library device was not found.")
        device = deepcopy(base) if base else {"id": device_id, "manufacturer": local.get("manufacturer", "User"), "name": local.get("name", "MIDI device"), "functions": [], "local": True}
        device.pop("legacyIds", None)
        device["favourite"] = bool(local.get("favourite", False))
        labels = local.get("labels", {}) if isinstance(local.get("labels", {}), dict) else {}
        for function in device["functions"]:
            function["displayName"] = labels.get(function["id"]) or function["name"]
        if isinstance(local.get("functions", []), list):
            device["functions"].extend(deepcopy(local.get("functions", [])))
        device["functionCount"] = len(device["functions"])
        return device

    def get(self, device_id: str) -> dict[str, Any]:
        with _LOCK:
            return self._get(_text(device_id), self._upstream(), self._overlay())

    def list(self) -> list[dict[str, Any]]:
        with _LOCK:
            upstream, overlay = self._upstream(), self._overlay()
            ids = set(upstream) | {key for key, value in overlay["devices"].items() if isinstance(value, dict) and value.get("local")}
            result = []
            for device_id in ids:
                base = upstream.get(device_id, overlay["devices"].get(device_id, {}))
                local = self._local(device_id, base if device_id in upstream else None, overlay)
                result.append({
                    "id": device_id,
                    "manufacturer": base.get("manufacturer", "User"),
                    "name": base.get("name", "MIDI device"),
                    "favourite": bool(local.get("favourite", False)),
                    "functionCount": len(upstream.get(device_id, {}).get("functions", [])) + len(local.get("functions", [])),
                    "local": bool(local.get("local")),
                    "source": base.get("source", "local"),
                    "deviceType": base.get("deviceType", ""),
                    "midiIn": base.get("midiIn", ""),
                })
            return sorted(result, key=lambda device: (device["manufacturer"].casefold(), device["name"].casefold()))

    def favourite(self, device_id: str, value: bool) -> dict[str, Any]:
        with _LOCK:
            upstream, overlay = self._upstream(), self._overlay()
            device_id = self._canonical_id(_text(device_id), upstream)
            self._get(device_id, upstream, overlay)
            overlay["devices"].setdefault(device_id, {})["favourite"] = bool(value)
            _write_json(self.overlay_path, overlay)
            return self._get(device_id, upstream, overlay)

    def save(self, source: Any) -> dict[str, Any]:
        if not isinstance(source, dict):
            raise ValueError("MIDI device must be an object.")
        with _LOCK:
            upstream, overlay = self._upstream(), self._overlay()
            supplied_id = _text(source.get("id"))
            device_id = self._canonical_id(supplied_id, upstream) if supplied_id else "local-" + uuid4().hex
            previous = self._local(device_id, upstream.get(device_id), overlay)
            is_local = device_id not in upstream
            if is_local and not (previous.get("local") or device_id.startswith("local-")):
                raise ValueError("Unknown upstream MIDI device; create a local device without an id.")
            name = _text(source.get("name"))
            manufacturer = _text(source.get("manufacturer")) or "User"
            if not name:
                raise ValueError("MIDI device name is required.")
            entries = source.get("functions", [])
            if not isinstance(entries, list):
                raise ValueError("MIDI functions must be a list.")
            base_functions = {item["id"]: item for item in upstream.get(device_id, {}).get("functions", [])}
            labels = dict(previous.get("labels", {}))
            functions = []
            seen: set[str] = set()
            for entry in entries:
                if not isinstance(entry, dict):
                    raise ValueError("Each MIDI function must be an object.")
                function_id = _text(entry.get("id")) or "local-" + uuid4().hex
                if function_id in seen:
                    raise ValueError("MIDI function ids must be unique.")
                seen.add(function_id)
                if function_id in base_functions:
                    labels[function_id] = _text(entry.get("displayName")) or base_functions[function_id]["name"]
                    continue
                function = deepcopy(entry)
                kind = _text(function.get("type")).lower() or "cc"
                if kind not in {"cc", "pc"}:
                    raise ValueError("Local MIDI functions currently support CC and PC messages.")
                number_key = "controller" if kind == "cc" else "program"
                number = _integer(function.get(number_key))
                minimum, maximum = _integer(function.get("min", 0)), _integer(function.get("max", 127))
                if number is None or not 0 <= number <= 127 or minimum is None or maximum is None or not 0 <= minimum <= maximum <= 127:
                    raise ValueError("CC/PC numbers and value ranges must be integers between 0 and 127.")
                function_name = _text(function.get("name")) or _text(function.get("displayName"))
                if not function_name:
                    raise ValueError("MIDI function name is required.")
                default = _integer(function.get("defaultValue"))
                if function.get("defaultValue") not in (None, "") and (default is None or not minimum <= default <= maximum):
                    raise ValueError("MIDI default value must be inside the function's value range.")
                function.update({"id": function_id, "type": kind, "name": function_name, "displayName": _text(function.get("displayName")) or function_name, number_key: number, "min": minimum, "max": maximum, "section": _text(function.get("section")), "description": _text(function.get("description")), "usage": _text(function.get("usage")), "supported": True, "local": True})
                if default is not None:
                    function["defaultValue"] = default
                functions.append(function)
            record = {**previous, "favourite": bool(source.get("favourite", previous.get("favourite", False))), "labels": labels, "functions": functions}
            if is_local:
                record.update({"local": True, "manufacturer": manufacturer, "name": name})
            overlay["devices"][device_id] = record
            device = self._get(device_id, upstream, overlay)
            self._export(device)
            _write_json(self.overlay_path, overlay)
            return device

    @staticmethod
    def _yaml_string(value: Any) -> str:
        return json.dumps(_text(value), ensure_ascii=False)

    def _export(self, device: dict[str, Any]) -> None:
        """Export local CC additions as a valid OpenMIDI device YAML draft."""
        functions = [function for function in device["functions"] if function.get("local") and function["type"] == "cc"]
        lines = [
            f"brand: {self._yaml_string(device['manufacturer'])}",
            f"device_name: {self._yaml_string(device['name'])}",
            "midi_channel:",
            '  instructions: ""',
            'midi_clock: ""',
            'midi_in: ""',
            'midi_thru: ""',
            "pc:",
            '  description: ""',
            'phantom_power: ""',
        ]
        if not functions:
            lines.append("cc: []")
        else:
            lines.append("cc:")
            for function in functions:
                description = function["description"]
                if function.get("usage"):
                    description = f"{description}\nValue map: {function['usage']}".strip()
                lines.extend([
                    f"  - name: {self._yaml_string(function['name'])}",
                    f"    value: {function['controller']}",
                    f"    description: {self._yaml_string(description)}",
                    f"    type: {self._yaml_string(_text(function.get('mappingType')) or 'variable')}",
                    f"    min: {function['min']}",
                    f"    max: {function['max']}",
                ])
        target = self.root / "exports" / (re.sub(r"[^a-zA-Z0-9_-]", "_", device["id"]) + ".yaml")
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_suffix(".yaml.tmp")
        temporary.write_text("\n".join(lines) + "\n", encoding="utf-8")
        os.replace(temporary, target)

"""Generate and parse Houston's local MIDI receive mapping."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
import json
import os
from pathlib import Path
import tempfile
from typing import Any, Iterable


MAP_RELATIVE_PATH = Path("midi") / "map.md"
HOUSTON_TIME_FORMAT = "%H:%M_%d-%m-%Y"


@dataclass(frozen=True)
class MidiMapEntry:
    """One channel-less MIDI mapping row."""

    message_type: str
    label: str
    program: int | None = None
    controller: int | None = None
    value: int | None = None
    action: str = ""
    target_type: str = ""
    target_name: str = ""
    target_path: str = ""
    target_id: str = ""
    target_index: int | None = None

    @property
    def address(self) -> str:
        if self.message_type == "pc":
            return str(self.program)
        return f"{self.controller},{self.value}"

    @property
    def key(self) -> str:
        if self.message_type == "pc":
            return f"pc:{self.program}"
        return f"cc:{self.controller},{self.value}"

    def to_line(self) -> str:
        return f"{self.address}: {self.label}"

    def to_dict(self) -> dict[str, Any]:
        return {
            "type": self.message_type.upper(),
            "messageType": self.message_type,
            "address": self.address,
            "program": self.program,
            "controller": self.controller,
            "value": self.value,
            "label": self.label,
            "action": self.action,
            "targetType": self.target_type,
            "targetName": self.target_name,
            "targetPath": self.target_path,
            "targetId": self.target_id,
            "targetIndex": self.target_index,
        }


@dataclass(frozen=True)
class _ObjectRecord:
    name: str
    path: str
    object_id: str
    created_sort: tuple[float, str]


PC_MAPPINGS: tuple[tuple[int, str, str], ...] = (
    (0, "Toggle Tuner", "toggle_tuner"),
    (1, "Preset 1", "activate_jam_preset"),
    (2, "Preset 2", "activate_jam_preset"),
    (3, "Preset 3", "activate_jam_preset"),
    (4, "Preset 4", "activate_jam_preset"),
    (5, "Preset 5", "activate_jam_preset"),
    (6, "FS1 Press", "footswitch_press"),
    (7, "FS2 Press", "footswitch_press"),
    (8, "FS3 Press", "footswitch_press"),
    (9, "FS4 Press", "footswitch_press"),
    (10, "FS5 Press", "footswitch_press"),
    (11, "FS1 Release", "footswitch_release"),
    (12, "FS2 Release", "footswitch_release"),
    (13, "FS3 Release", "footswitch_release"),
    (14, "FS4 Release", "footswitch_release"),
    (15, "FS5 Release", "footswitch_release"),
    (123, "Go To Jam Page", "go_to_jam"),
    (124, "Go To Preset Editor For Active Preset", "go_to_active_preset_editor"),
    (125, "Go To Carousel", "go_to_carousel"),
    (126, "Go To Mixer Page", "go_to_mixer"),
    (127, "Save On Current Page", "save_current_page"),
)

# Device actions use the otherwise-free PC 16..122 range.  ``target_index``
# retains the old action operand where it is not identical to the new program.
DEVICE_PC_MAPPINGS: tuple[tuple[int, str, str, int | None], ...] = (
    (16, "Toggle Recorder", "toggle_recorder", None),
    (17, "Remove Preset 1", "remove_jam_preset", 1),
    (18, "Remove Preset 2", "remove_jam_preset", 2),
    (19, "Remove Preset 3", "remove_jam_preset", 3),
    (20, "Remove Preset 4", "remove_jam_preset", 4),
    (21, "Remove Preset 5", "remove_jam_preset", 5),
    (22, "Load Active Preset Into Slot 1", "assign_active_preset_to_slot", 1),
    (23, "Load Active Preset Into Slot 2", "assign_active_preset_to_slot", 2),
    (24, "Load Active Preset Into Slot 3", "assign_active_preset_to_slot", 3),
    (25, "Load Active Preset Into Slot 4", "assign_active_preset_to_slot", 4),
    (26, "Load Active Preset Into Slot 5", "assign_active_preset_to_slot", 5),
    (27, "Toggle Global Loop Bypass", "toggle_global_loop_bypass", 0),
    (28, "Toggle L1 Bypass", "toggle_loop_bypass", 1),
    (29, "Toggle L2 Bypass", "toggle_loop_bypass", 2),
    (30, "Toggle L3 Bypass", "toggle_loop_bypass", 3),
    (31, "Toggle L4 Bypass", "toggle_loop_bypass", 4),
    (32, "Toggle L5 Bypass", "toggle_loop_bypass", 5),
    (33, "Toggle L6 Bypass", "toggle_loop_bypass", 6),
    (34, "Toggle L7 Bypass", "toggle_loop_bypass", 7),
    (35, "Toggle VL-1 Bypass", "toggle_virtual_loop_bypass", 8),
    (36, "Toggle VL-2 Bypass", "toggle_virtual_loop_bypass", 9),
    (37, "Toggle VL-1 Amp NAM", "toggle_virtual_amp_stage", 11),
    (38, "Toggle VL-1 Amp IR", "toggle_virtual_amp_stage", 12),
    (39, "Toggle VL-2 Amp NAM", "toggle_virtual_amp_stage", 14),
    (40, "Toggle VL-2 Amp IR", "toggle_virtual_amp_stage", 15),
)

# CC 0 is reserved for the selected-parameter control. Stored performance
# objects occupy contiguous controller ranges; CC 123..127 are now free.
OBJECT_PAGE_CONTROLLERS: dict[str, tuple[int, ...]] = {
    "preset": tuple(range(1, 61)),
    "song": tuple(range(61, 122)),
    "setlist": (122,),
}


def midi_map_path(data_root: str | Path) -> Path:
    return Path(data_root).expanduser().resolve() / MAP_RELATIVE_PATH


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _read_json(path: Path) -> Any:
    with open(path, "r", encoding="utf-8") as stream:
        return json.load(stream)


def _payload_metadata(payload: dict[str, Any]) -> dict[str, Any]:
    metadata = payload.get("metadata")
    return metadata if isinstance(metadata, dict) else {}


def _first_text(*values: Any) -> str:
    for value in values:
        text = _clean_text(value)
        if text:
            return text
    return ""


def _parse_created_timestamp(value: Any) -> float | None:
    text = _clean_text(value)
    if not text:
        return None
    for parser in (
        lambda source: datetime.fromisoformat(source.replace("Z", "+00:00")),
        lambda source: datetime.strptime(source, HOUSTON_TIME_FORMAT),
    ):
        try:
            return parser(text).timestamp()
        except ValueError:
            continue
    return None


def _created_sort(path: Path, payload: dict[str, Any]) -> tuple[float, str]:
    metadata = _payload_metadata(payload)
    timestamp = _parse_created_timestamp(
        _first_text(
            payload.get("createdAt"),
            payload.get("created_at"),
            metadata.get("created_at"),
            metadata.get("createdAt"),
            payload.get("creation_time"),
        )
    )
    if timestamp is None:
        try:
            timestamp = path.stat().st_mtime
        except OSError:
            timestamp = 0.0
    return (timestamp, str(path))


def _object_capacity(object_type: str) -> int:
    return len(OBJECT_PAGE_CONTROLLERS[object_type]) * 128


def _normalise_object_id(path: Path, payload: dict[str, Any]) -> str:
    metadata = _payload_metadata(payload)
    return _first_text(payload.get("id"), metadata.get("id"), path.stem)


def _record_from_payload(path: Path, payload: dict[str, Any], object_type: str) -> _ObjectRecord | None:
    if not isinstance(payload, dict):
        return None
    metadata = _payload_metadata(payload)
    name = _first_text(payload.get("name"), metadata.get("name"), path.stem)
    if not name:
        return None
    object_path = _first_text(payload.get("path"), path)
    return _ObjectRecord(
        name=name,
        path=object_path,
        object_id=_normalise_object_id(path, payload),
        created_sort=_created_sort(path, payload),
    )


def _iter_json_files(root: Path) -> Iterable[Path]:
    if not root.exists():
        return ()
    return sorted(path for path in root.rglob("*.json") if path.is_file())


def _load_file_records(data_root: Path, folder: str, object_type: str) -> list[_ObjectRecord]:
    records: list[_ObjectRecord] = []
    root = data_root / folder
    for path in _iter_json_files(root):
        try:
            payload = _read_json(path)
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(payload, dict):
            continue
        if _clean_text(payload.get("type")).lower() != object_type:
            continue
        if object_type == "preset":
            is_bundle_root = path.name.lower() == "preset.json"
            is_legacy_root = path.parent == root
            if not (is_bundle_root or is_legacy_root):
                continue
        record = _record_from_payload(path, payload, object_type)
        if record is not None:
            records.append(record)
    return records


def load_object_records(data_root: str | Path) -> dict[str, list[_ObjectRecord]]:
    root = Path(data_root).expanduser().resolve()
    return {
        "preset": _load_file_records(root, "presets", "preset"),
        "song": _load_file_records(root, "songs", "song"),
        "setlist": _load_file_records(root, "setlists", "setlist"),
    }


def _fixed_entries() -> list[MidiMapEntry]:
    entries: list[MidiMapEntry] = []
    for program, label, action in PC_MAPPINGS:
        target_index: int | None = None
        if action == "activate_jam_preset":
            target_index = program
        elif action == "footswitch_press":
            target_index = program - 6
        elif action == "footswitch_release":
            target_index = program - 11
        entries.append(
            MidiMapEntry(
                "pc",
                label,
                program=program,
                action=action,
                target_index=target_index,
            )
        )
    entries.extend(
        MidiMapEntry(
            "pc",
            label,
            program=program,
            action=action,
            target_index=target_index,
        )
        for program, label, action, target_index in DEVICE_PC_MAPPINGS
    )
    entries.extend(
        MidiMapEntry(
            "cc",
            f"Set Currently Selected Parameter To {value}/127",
            controller=0,
            value=value,
            action="set_selected_parameter",
            target_index=value,
        )
        for value in range(128)
    )
    return entries


def parse_midi_map_text(text: str) -> list[MidiMapEntry]:
    entries: list[MidiMapEntry] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        address, separator, label = line.partition(":")
        if not separator:
            continue
        label = label.strip()
        address = address.strip()
        if "," in address:
            left, right = address.split(",", 1)
            try:
                controller = int(left.strip())
                value = int(right.strip())
            except ValueError:
                continue
            if 0 <= controller <= 127 and 0 <= value <= 127:
                entries.append(MidiMapEntry("cc", label, controller=controller, value=value))
            continue
        try:
            program = int(address)
        except ValueError:
            continue
        if 0 <= program <= 127:
            entries.append(MidiMapEntry("pc", label, program=program))
    return entries


def read_midi_map(data_root: str | Path) -> list[MidiMapEntry]:
    path = midi_map_path(data_root)
    try:
        return parse_midi_map_text(path.read_text(encoding="utf-8"))
    except OSError:
        return []


def _assign_object_indexes(
    records: list[_ObjectRecord],
    object_type: str,
) -> list[tuple[_ObjectRecord, int]]:
    """Assign contiguous indexes strictly by object creation order."""
    capacity = _object_capacity(object_type)
    return [
        (record, index)
        for index, record in enumerate(sorted(records, key=lambda item: item.created_sort)[:capacity])
    ]


def _object_index_address(object_type: str, index: int) -> tuple[int, int] | None:
    controllers = OBJECT_PAGE_CONTROLLERS[object_type]
    page_index = index // 128
    if page_index < 0 or page_index >= len(controllers):
        return None
    return controllers[page_index], index % 128


def _object_entries(
    records_by_type: dict[str, list[_ObjectRecord]],
) -> list[MidiMapEntry]:
    entries: list[MidiMapEntry] = []
    for object_type in ("preset", "song", "setlist"):
        for record, index in _assign_object_indexes(records_by_type.get(object_type, []), object_type):
            address = _object_index_address(object_type, index)
            if address is None:
                continue
            controller, value = address
            entries.append(
                MidiMapEntry(
                    "cc",
                    f"Load {object_type.title()}: {record.name}",
                    controller=controller,
                    value=value,
                    action=f"load_{object_type}",
                    target_type=object_type,
                    target_name=record.name,
                    target_path=record.path,
                    target_id=record.object_id,
                    target_index=index,
                )
            )
    return entries


def generate_midi_map_entries(data_root: str | Path) -> list[MidiMapEntry]:
    records_by_type = load_object_records(data_root)
    entries = [*_fixed_entries(), *_object_entries(records_by_type)]
    return _sort_entries(entries)


def _sort_entries(entries: Iterable[MidiMapEntry]) -> list[MidiMapEntry]:
    return sorted(
        entries,
        key=lambda entry: (
            0 if entry.message_type == "pc" else 1,
            entry.program if entry.message_type == "pc" else entry.controller,
            -1 if entry.message_type == "pc" else entry.value,
            entry.label,
        )
    )


def render_midi_map(entries: Iterable[MidiMapEntry]) -> str:
    return "\n".join(entry.to_line() for entry in entries) + "\n"


def _write_midi_map_text(path: Path, text: str) -> bool:
    path.parent.mkdir(parents=True, exist_ok=True)

    if path.exists():
        try:
            if path.read_text(encoding="utf-8") == text:
                return False
        except OSError:
            pass

    fd, temp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        Path(temp_name).replace(path)
        directory = os.open(path.parent, os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    except Exception:
        try:
            Path(temp_name).unlink()
        except OSError:
            pass
        raise
    return True


def write_midi_map(data_root: str | Path) -> dict[str, Any]:
    path = midi_map_path(data_root)
    entries = generate_midi_map_entries(data_root)
    # Explicit regeneration must not reuse a retired address for a new action.
    if path.exists():
        legacy = [entry for entry in read_midi_map(data_root) if _retired(entry)]
        reserved = {entry.address for entry in legacy}
        entries = _sort_entries(legacy + [e for e in entries if e.address not in reserved])
    updated = _write_midi_map_text(path, render_midi_map(entries))

    return {
        "path": str(path),
        "updated": updated,
        "entries": [entry.to_dict() for entry in entries],
        "entryCount": len(entries),
    }


def _retired(entry: MidiMapEntry) -> bool:
    return entry.label in {
        "Send MIDI Mapping Over Bluetooth SysEx",
        "Send Heartbeat Packet For Bluetooth MIDI",
        "Acknowledge Heartbeat Packet For Bluetooth MIDI",
    }


def _is_generated_object_row(entry: MidiMapEntry) -> bool:
    if _retired(entry):
        return False
    if entry.message_type == "cc" and entry.controller is not None and 1 <= entry.controller <= 122:
        return True
    return any(
        entry.label.startswith(f"Load {object_type.title()}: ")
        for object_type in (*OBJECT_PAGE_CONTROLLERS, "pedalboard")
    )


def load_or_generate_midi_map(data_root: str | Path) -> dict[str, Any]:
    """Return the persisted receive map and reconcile generated object rows.

    ``midi/map.md`` is the receive-routing contract for a data partition.  In
    particular, reading it retains user-managed fixed/custom rows. Generated
    preset, song, and setlist rows are refreshed to the current allocation so
    an existing partition is migrated without requiring another object save.
    """
    path = midi_map_path(data_root)
    if not path.exists():
        return write_midi_map(data_root)
    persisted_entries = read_midi_map(data_root)
    generated_entries = generate_midi_map_entries(data_root)
    reserved = {entry.address for entry in persisted_entries if _retired(entry)}
    generated_object_entries = [
        entry
        for entry in generated_entries
        if entry.target_type in OBJECT_PAGE_CONTROLLERS and entry.address not in reserved
    ]
    moved_device_by_label = {
        entry.label: entry
        for entry in generated_entries
        if entry.message_type == "pc"
        and any(entry.label == mapping[1] for mapping in DEVICE_PC_MAPPINGS)
    }
    # Upgrade maps generated before device commands moved out of CC 123/124/127.
    # A label already remapped to a PC remains authoritative; otherwise its old
    # CC row is replaced with the new default PC address.
    migrated_labels = {
        entry.label
        for entry in persisted_entries
        if entry.message_type == "cc" and entry.label in moved_device_by_label
    }
    persisted_pc_labels = {
        entry.label
        for entry in persisted_entries
        if entry.message_type == "pc"
    }
    reconciled_entries = _sort_entries([
        *(
            entry
            for entry in persisted_entries
            if not _is_generated_object_row(entry)
            and not (entry.message_type == "cc" and entry.label in moved_device_by_label)
        ),
        *(
            moved_device_by_label[label]
            for label in migrated_labels
            if label not in persisted_pc_labels
        ),
        *generated_object_entries,
    ])
    updated = _write_midi_map_text(path, render_midi_map(reconciled_entries))
    entries = _enrich_persisted_entries(data_root, reconciled_entries)
    return {
        "path": str(path),
        "updated": updated,
        "entries": [entry.to_dict() for entry in entries],
        "entryCount": len(entries),
    }


def _enrich_persisted_entries(
    data_root: str | Path,
    entries: Iterable[MidiMapEntry],
) -> list[MidiMapEntry]:
    """Attach runtime metadata without changing persisted MIDI addresses.

    The markdown format deliberately contains only ``address: label``.  The
    label identifies the built-in action or stored-object target; generated
    entries provide that metadata while the parsed row supplies the actual
    address.  Consequently a user can move (for example) ``FS1 Press`` to a
    different Program Change and the runtime follows the file.
    """
    generated_by_label = {
        (entry.message_type, entry.label): entry
        for entry in generate_midi_map_entries(data_root)
    }
    enriched: list[MidiMapEntry] = []
    for entry in entries:
        if _retired(entry):
            continue
        metadata = generated_by_label.get((entry.message_type, entry.label))
        if metadata is None:
            enriched.append(entry)
            continue
        enriched.append(
            MidiMapEntry(
                message_type=entry.message_type,
                label=entry.label,
                program=entry.program,
                controller=entry.controller,
                value=entry.value,
                action=metadata.action,
                target_type=metadata.target_type,
                target_name=metadata.target_name,
                target_path=metadata.target_path,
                target_id=metadata.target_id,
                target_index=metadata.target_index,
            )
        )
    return enriched


def lookup_entry(
    data_root: str | Path,
    *,
    message_type: str,
    program: int | None = None,
    controller: int | None = None,
    value: int | None = None,
) -> MidiMapEntry | None:
    root = Path(data_root).expanduser().resolve()
    path = midi_map_path(root)
    try:
        stat = path.stat()
        signature = (stat.st_mtime_ns, stat.st_size)
    except OSError:
        signature = (0, 0)
    return _lookup_entry_cached(str(root), signature, message_type, program, controller, value)


@lru_cache(maxsize=512)
def _lookup_entry_cached(
    data_root_text: str,
    signature: tuple[int, int],
    message_type: str,
    program: int | None,
    controller: int | None,
    value: int | None,
) -> MidiMapEntry | None:
    _ = signature
    message_key = message_type.strip().lower()
    # Resolve against the partition's persisted map, never against a freshly
    # generated map.  The latter made an edited map.md informational only.
    for entry in _enrich_persisted_entries(data_root_text, read_midi_map(data_root_text)):
        if entry.message_type != message_key:
            continue
        if message_key == "pc" and entry.program == program:
            return entry
        if message_key == "cc" and entry.controller == controller and entry.value == value:
            return entry
    return None


def main(argv: list[str] | None = None) -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Generate Houston's local MIDI receive map.")
    parser.add_argument("data_root", nargs="?", default=Path(__file__).resolve().parents[1] / "data")
    args = parser.parse_args(argv)
    result = write_midi_map(args.data_root)
    print(result["path"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

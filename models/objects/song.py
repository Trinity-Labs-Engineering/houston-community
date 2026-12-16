"""HoustonObject type for five-slot song documents."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
import json
from pathlib import Path
from typing import Any, ClassVar

from .base._acp_common import _clean_text
from .base.color import normalise_hex_color, normalise_preset_color
from .base.lib.real_library import relative_reference
from .base.lib.pytarix.models.nasa import HoustonObject
from .bank import Snapshot
from .preset import Preset


DEFAULT_COLOR = "#52525B"
EMPTY_PRESET_COLOR = "#4B5563"
EMPTY_PRESET_DESCRIPTION = "Empty preset"
CURRENT_SCHEMA_VERSION = "3.0"
MAX_PRESET_SLOTS = 5
UTILITY_ACTIONS = {
    "Toggle Tuner", "Toggle Recorder", "Sample Pads", "Previous Song", "Next Song", "Toggle Global Mute",
}


def _load_slot_object(path: str) -> Preset | Snapshot:
    target = Preset._canonical_json_path(path)
    with target.open(encoding="utf-8") as stream:
        payload = json.load(stream)
    payload.setdefault("path", str(target))
    if payload.get("type") == "Snapshot":
        return Snapshot.from_dict({**payload, "path": str(target)})
    return Preset.from_dict(payload)

def _midi_cell(value: Any, minimum: int, maximum: int) -> str:
    """Normalise one numeric MIDI utility field to its UI string form."""
    text = str(value).strip() if value is not None else ""
    if not text.isdigit():
        return ""
    number = int(text)
    return str(number) if minimum <= number <= maximum else ""


def _utility_action(entry: Any) -> str | dict[str, Any] | None:
    """Return one canonical built-in or MIDI utility action."""
    value = entry.get("utilityAction") if isinstance(entry, dict) else None
    if isinstance(value, str):
        return value if value in UTILITY_ACTIONS else None
    if isinstance(value, dict) and value.get("type") == "sample-pads":
        kit = value.get("kit")
        if isinstance(kit, str) and (not kit or kit.endswith(".json")) and Path(kit).name == kit and "\\" not in kit:
            volume = value.get("volume")
            action = {"type": "sample-pads", "kit": kit}
            if type(volume) is int and 0 <= volume <= 100:
                action["volume"] = volume
            return action
        return "Sample Pads"
    if not isinstance(value, dict) or value.get("type") != "midi":
        return None

    utility_id = _clean_text(value.get("id"))[:96]
    name = _clean_text(value.get("name"))[:64]
    raw_messages = value.get("messages")
    if not utility_id or not name or not isinstance(raw_messages, list):
        return None

    messages: list[dict[str, Any]] = []
    has_command = False
    for raw_message in raw_messages:
        source = raw_message if isinstance(raw_message, dict) else {}
        control_change = _midi_cell(
            source.get("controlChange", source.get("control_change", source.get("cc"))),
            0,
            127,
        )
        message_type = (
            source.get("type")
            if source.get("type") in {"cc", "pc"}
            else ("cc" if control_change else "pc")
        )
        channel = _midi_cell(source.get("channel", source.get("ch")), 1, 16)
        program_change = _midi_cell(
            source.get(
                "programChange",
                source.get("program_change", source.get("value", source.get("program", source.get("pc")))),
            ),
            0,
            127,
        )
        message: dict[str, Any] = {
            "type": message_type,
            "channel": channel,
            "controlChange": control_change if message_type == "cc" else "",
            "programChange": program_change,
        }
        for key in ("deviceId", "functionId"):
            if isinstance(source.get(key), str):
                message[key] = source[key]
        messages.append(message)
        has_command = has_command or bool(
            channel and program_change and (message_type == "pc" or control_change)
        )

    if not has_command:
        return None
    while len(messages) < 3:
        messages.append({"type": "cc", "channel": "", "controlChange": "", "programChange": ""})
    return {
        "type": "midi",
        "id": utility_id,
        "name": name,
        "messages": messages,
    }


def _normalise_tempo(value: Any) -> float | None:
    """Return a supported song tempo, retaining an explicitly unset value."""
    if value in (None, "", "-"):
        return None
    try:
        tempo = float(value)
    except (TypeError, ValueError):
        return None
    return round(max(20.0, min(360.0, tempo)), 1)


def _normalise_tempo_source(value: Any, tempo: float | None) -> str:
    source = str(value or "").strip().lower()
    if tempo is None:
        return "unset"
    return source if source in {"manual", "auto"} else "manual"


def _normalise_integer(value: Any, minimum: int, maximum: int, fallback: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return fallback
    return max(minimum, min(maximum, parsed))


def _normalise_signature_denominator(value: Any) -> int:
    parsed = _normalise_integer(value, 2, 128, 4)
    return parsed if parsed in {2, 4, 8, 16, 32, 64, 128} else 4


def _normalise_recorder(source: Any) -> dict[str, Any]:
    """Normalise the song-owned recorder attachment without embedding audio."""
    if not isinstance(source, dict):
        return {}
    recording_id = _clean_text(source.get("recordingId", source.get("recording_id")))
    if not recording_id:
        return {}
    recorder = deepcopy(source)
    recorder["recordingId"] = recording_id
    recorder.pop("recording_id", None)
    return {str(key): value for key, value in recorder.items() if value not in (None, "", [], {})}


def _dedupe_preserve_order(values: list[str]) -> list[str]:
    """Deduplicate non-empty strings while preserving input order."""
    output: list[str] = []
    seen: set[str] = set()
    for value in values:
        text = _clean_text(value)
        if not text or text in seen:
            continue
        seen.add(text)
        output.append(text)
    return output


def _normalise_metadata(source: Any) -> dict[str, Any]:
    """Normalise one metadata mapping."""
    return deepcopy(source) if isinstance(source, dict) else {}


def _compact_metadata(source: dict[str, Any]) -> dict[str, Any]:
    """Remove values represented canonically elsewhere in schema 3.0."""
    metadata = deepcopy(source)
    for key in (
        "color",
        "created_at",
        "createdAt",
        "default_preset_slot",
        "defaultPresetSlot",
        "deleted_slots",
        "deletedSlots",
        "id",
        "relative_path",
        "relativePath",
        "tag",
        "ui_presets",
    ):
        metadata.pop(key, None)
    return {key: value for key, value in metadata.items() if value not in (None, "", [], {})}


def _slot_path(owner: HoustonObject, value: Any) -> str:
    """Resolve one preset reference relative to the owning song document."""
    text = _clean_text(value)
    if not text:
        return ""
    base_dir = owner._canonical_json_path(owner.path).parent if owner.path else None
    return str(owner._canonical_json_path(text, base=base_dir))


def _normalise_slot_paths(owner: HoustonObject, source: Any) -> list[str]:
    """Normalise one slot-aligned preset path list while preserving holes."""
    if source is None:
        return []
    if isinstance(source, (str, Path)):
        source = [source]
    if not isinstance(source, (list, tuple)):
        return []

    slot_paths: list[str] = []
    for entry in list(source)[:MAX_PRESET_SLOTS]:
        if isinstance(entry, HoustonObject):
            slot_paths.append(_slot_path(owner, entry.path))
        elif isinstance(entry, dict):
            slot_paths.append(_slot_path(owner, entry.get("path", "")))
        else:
            slot_paths.append(_slot_path(owner, entry))
    return slot_paths


def _fill_paths_from_ui(
    owner: HoustonObject,
    slot_paths: list[str],
    ui_presets: Any,
) -> list[str]:
    """Backfill slot paths from UI preset snapshots when available."""
    resolved = list(slot_paths[:MAX_PRESET_SLOTS])
    raw_presets = ui_presets if isinstance(ui_presets, list) else []
    for index, raw_entry in enumerate(raw_presets[:MAX_PRESET_SLOTS]):
        if not isinstance(raw_entry, dict):
            continue
        if index >= len(resolved):
            resolved.extend("" for _ in range(index + 1 - len(resolved)))
        if _utility_action(raw_entry):
            resolved[index] = ""
            continue
        if resolved[index]:
            continue
        resolved[index] = _slot_path(owner, raw_entry.get("path", ""))
    return resolved[:MAX_PRESET_SLOTS]


def _normalise_deleted_slots(source: Any) -> list[int]:
    """Normalise one deleted-slot payload to unique valid slot ids."""
    if isinstance(source, (int, float)):
        source = [source]
    if not isinstance(source, (list, tuple, set)):
        return []

    deleted: list[int] = []
    seen: set[int] = set()
    for value in source:
        try:
            slot = int(value)
        except (TypeError, ValueError):
            continue
        if slot < 1 or slot > MAX_PRESET_SLOTS or slot in seen:
            continue
        seen.add(slot)
        deleted.append(slot)
    return deleted


def _resolve_default_slot(preferred_slot: Any, deleted_slots: list[int]) -> int:
    """Resolve one valid default preset slot."""
    try:
        resolved = int(preferred_slot)
    except (TypeError, ValueError):
        resolved = 1

    if 1 <= resolved <= MAX_PRESET_SLOTS and resolved not in deleted_slots:
        return resolved

    for slot in range(1, MAX_PRESET_SLOTS + 1):
        if slot not in deleted_slots:
            return slot
    return 1


def _song_id(name: str, path: str, metadata: dict[str, Any]) -> str:
    """Resolve one stable song identifier."""
    explicit_id = _clean_text(metadata.get("id"))
    if explicit_id:
        return explicit_id
    if path:
        return Path(path).stem
    compact = "-".join(segment for segment in name.lower().split() if segment)
    return compact or "song"


def _created_at(creation_time: str, metadata: dict[str, Any]) -> str:
    """Resolve one UI-friendly creation timestamp."""
    return (
        _clean_text(metadata.get("created_at"))
        or _clean_text(metadata.get("createdAt"))
        or creation_time
    )


def _normalise_ui_presets(
    source: Any,
    slot_paths: list[str],
    *,
    preset_payloads: list[dict[str, Any] | None] | None = None,
    pad: bool,
) -> list[dict[str, Any]]:
    """Normalise one UI snapshot list and optionally merge preset metadata."""
    raw_entries = source if isinstance(source, list) else []
    merged_payloads = preset_payloads or []
    total_entries = max(len(raw_entries), len(slot_paths), len(merged_payloads))
    if pad:
        total_entries = MAX_PRESET_SLOTS
    total_entries = min(MAX_PRESET_SLOTS, total_entries)
    if total_entries == 0:
        return []

    normalised: list[dict[str, Any]] = []
    for index in range(total_entries):
        raw_entry = raw_entries[index] if index < len(raw_entries) and isinstance(raw_entries[index], dict) else {}
        preset_payload = merged_payloads[index] if index < len(merged_payloads) else None
        path_value = ""
        if index < len(slot_paths):
            path_value = _clean_text(slot_paths[index])
        if not path_value:
            path_value = _clean_text(raw_entry.get("path", ""))
        if not path_value and isinstance(preset_payload, dict):
            path_value = _clean_text(preset_payload.get("path", ""))

        name = _clean_text(raw_entry.get("name"))
        if not name and isinstance(preset_payload, dict):
            name = _clean_text(preset_payload.get("name"))
        if not name:
            name = f"Preset {index + 1}"

        description = _clean_text(raw_entry.get("description"))
        if not description and isinstance(preset_payload, dict):
            description = _clean_text(preset_payload.get("description"))
        if not description and not path_value and not isinstance(preset_payload, dict):
            description = EMPTY_PRESET_DESCRIPTION

        color = _clean_text(raw_entry.get("color"))
        if not color and isinstance(preset_payload, dict):
            color = _clean_text(preset_payload.get("color"))
        if not color:
            color = EMPTY_PRESET_COLOR if not path_value and not isinstance(preset_payload, dict) else DEFAULT_COLOR
        color = normalise_preset_color(color, EMPTY_PRESET_COLOR)

        payload: dict[str, Any] = {
            "id": index + 1,
            "name": name,
            "description": description,
            "color": color,
        }
        mode = raw_entry.get("footswitchMode")
        if mode in ("release", "momentary"):
            payload["footswitchMode"] = mode
        action = _utility_action(raw_entry)
        if action:
            payload["utilityAction"] = action
        elif path_value:
            payload["path"] = path_value
        normalised.append(payload)
    return normalised


@dataclass
class Song(HoustonObject):
    """HoustonObject-backed song model spanning five preset slots."""

    type: str = "Song"
    notes: str = ""
    tag: str = ""
    color: str = DEFAULT_COLOR
    tempo: float | None = None
    tempo_source: str = "unset"
    time_signature_numerator: int = 4
    time_signature_denominator: int = 4
    count_in_bars: int = 1
    recorder: dict[str, Any] = field(default_factory=dict)
    schema_version: str = CURRENT_SCHEMA_VERSION
    metadata: dict[str, Any] = field(default_factory=dict)
    preset_paths: list[str] = field(default_factory=list)
    ui_presets: list[dict[str, Any]] = field(default_factory=list)
    default_preset_slot: int = 1
    deleted_slots: list[int] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)

    MAX_PRESETS: ClassVar[int] = MAX_PRESET_SLOTS

    def __post_init__(self) -> None:
        super().__post_init__()
        self.type = "Song"
        self.notes = str(self.notes or "").strip()
        self.tag = str(self.tag or "").strip()
        self.color = normalise_hex_color(self.color, DEFAULT_COLOR)
        self.tempo = _normalise_tempo(self.tempo)
        self.tempo_source = _normalise_tempo_source(self.tempo_source, self.tempo)
        self.time_signature_numerator = _normalise_integer(self.time_signature_numerator, 2, 128, 4)
        self.time_signature_denominator = _normalise_signature_denominator(self.time_signature_denominator)
        self.count_in_bars = _normalise_integer(self.count_in_bars, 1, 4, 1)
        self.recorder = _normalise_recorder(self.recorder)
        self.schema_version = CURRENT_SCHEMA_VERSION
        self.metadata = _normalise_metadata(self.metadata)
        slot_paths_source = self.preset_paths if self.preset_paths else self.data
        self.preset_paths = _fill_paths_from_ui(
            self,
            _normalise_slot_paths(self, slot_paths_source),
            self.ui_presets,
        )
        self.ui_presets = _normalise_ui_presets(self.ui_presets, self.preset_paths, pad=False)
        self.deleted_slots = _normalise_deleted_slots(self.deleted_slots)
        self.default_preset_slot = _resolve_default_slot(
            self.default_preset_slot, self.deleted_slots,
        )
        self.extra = deepcopy(self.extra) if isinstance(self.extra, dict) else {}
        self._sync_preset_references()

    def _sync_preset_references(self) -> None:
        """Ensure `data` includes every non-empty preset slot reference."""
        references = list(self.data)
        references.extend(path for path in self.preset_paths if _clean_text(path))
        self.data = self._normalise_data_references(_dedupe_preserve_order([str(value) for value in references]))

    def _storage_slot_references(self) -> list[str]:
        """Return slot-aligned, portable references for the schema-2 document."""
        references = list(self.preset_paths[:MAX_PRESET_SLOTS])
        while references and not _clean_text(references[-1]):
            references.pop()
        if not self.path:
            return [_clean_text(reference) for reference in references]

        owner = self._canonical_json_path(self.path)
        return [
            relative_reference(owner, reference) if _clean_text(reference) else ""
            for reference in references
        ]

    @property
    def song_id(self) -> str:
        """Expose the song identifier used by UI/library payloads."""
        return _song_id(self.name, str(self.path or ""), self.metadata)

    @property
    def created_at(self) -> str:
        """Expose the preferred created-at timestamp."""
        return _created_at(self.creation_time, self.metadata)

    @property
    def preset_count(self) -> int:
        """Return the number of occupied sound and utility slots."""
        return sum(
            1
            for index in range(MAX_PRESET_SLOTS)
            if index + 1 not in self.deleted_slots and (
                (index < len(self.preset_paths) and _clean_text(self.preset_paths[index]))
                or (index < len(self.ui_presets) and _utility_action(self.ui_presets[index]))
            )
        )

    def add_preset(self, preset_path: Any) -> bool:
        """Insert one preset into the first empty available slot."""
        resolved_path = _slot_path(self, preset_path)
        if not resolved_path:
            return False

        slot_paths = list(self.preset_paths[:MAX_PRESET_SLOTS])
        for index in range(MAX_PRESET_SLOTS):
            if index < len(self.ui_presets) and _utility_action(self.ui_presets[index]):
                continue
            if index >= len(slot_paths):
                slot_paths.append(resolved_path)
                self.preset_paths = slot_paths
                self._sync_preset_references()
                return True
            if not _clean_text(slot_paths[index]):
                slot_paths[index] = resolved_path
                self.preset_paths = slot_paths
                self._sync_preset_references()
                return True
        return False

    def _slot_paths_for_merge(self) -> list[str]:
        """Resolve the slot-aligned preset path list used during merge."""
        slot_paths = list(self.preset_paths[:MAX_PRESET_SLOTS])
        if any(_clean_text(path) for path in slot_paths):
            return slot_paths
        return _normalise_slot_paths(self, self.data[:MAX_PRESET_SLOTS])

    @staticmethod
    def _load_slot_preset(
        path: str,
        *,
        include_missing: bool,
        max_depth: int,
        cache: dict[str, dict[str, Any] | None],
    ) -> dict[str, Any] | None:
        """Load and optionally fully merge one referenced preset document."""
        if not _clean_text(path):
            return None
        if path in cache:
            cached = cache[path]
            return deepcopy(cached) if isinstance(cached, dict) else None

        try:
            preset = _load_slot_object(path)
        except Exception:
            cache[path] = None
            return None

        try:
            if max_depth > 1:
                payload = preset.merge(include_missing=include_missing, max_depth=max_depth - 1)
            else:
                payload = preset.to_dict()
        except Exception:
            payload = preset.to_dict()

        cache[path] = deepcopy(payload)
        return deepcopy(payload)

    def build_apply_firm_data(
        self,
        *,
        slot: int | None = None,
        max_depth: int = 20,
    ) -> list[Any]:
        """Build the apply-ready firmware sequence for one selected slot."""
        merged = self.merge(max_depth=max_depth)
        target_slot = slot if isinstance(slot, int) and 1 <= slot <= MAX_PRESET_SLOTS else merged["default_preset_slot"]
        preset_slots = merged.get("preset_slots", [])
        if not isinstance(preset_slots, list) or target_slot > len(preset_slots):
            return []
        target_entry = preset_slots[target_slot - 1] if isinstance(preset_slots[target_slot - 1], dict) else {}
        preset_payload = target_entry.get("preset") if isinstance(target_entry, dict) else None
        if not isinstance(preset_payload, dict):
            return []
        return list(preset_payload.get("firm_data") or [])

    def packets(self, *, slot: int | None = None, max_depth: int = 20) -> list[bytes]:
        """Encode the selected preset slot's apply-ready packets into bytes."""
        return [self._packet_to_bytes(packet) for packet in self.build_apply_firm_data(slot=slot, max_depth=max_depth)]

    def firm(
        self,
        port: str | None = None,
        *,
        slot: int | None = None,
        max_depth: int = 20,
        baudrate: int = HoustonObject.DEFAULT_BAUDRATE,
        timeout: float = 0.25,
        inter_packet_delay: float = 0.0,
        line_ending: bytes = b"",
        writer: Any | None = None,
    ) -> list[bytes]:
        """Send the selected preset slot's apply-ready packet sequence."""
        apply_firm_data = self.build_apply_firm_data(slot=slot, max_depth=max_depth)
        previous_firm_data = self.firm_data
        try:
            self.firm_data = apply_firm_data or None
            return super().firm(
                port=port,
                baudrate=baudrate,
                timeout=timeout,
                inter_packet_delay=inter_packet_delay,
                line_ending=line_ending,
                writer=writer,
            )
        finally:
            self.firm_data = previous_firm_data

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "Song":
        """Build one Song from HoustonObject or legacy/UI payload data."""
        payload = source if isinstance(source, dict) else {}

        metadata = _normalise_metadata(payload.get("metadata"))
        if _clean_text(payload.get("id")) and "id" not in metadata:
            metadata["id"] = str(payload.get("id"))
        created_at = payload.get("created_at", payload.get("createdAt"))
        if _clean_text(created_at) and "created_at" not in metadata:
            metadata["created_at"] = str(created_at)
        if _clean_text(payload.get("relativePath")) and "relative_path" not in metadata:
            metadata["relative_path"] = str(payload.get("relativePath"))

        ui_presets = payload.get("ui_presets", payload.get("presets", metadata.get("ui_presets", [])))
        ui_presets = deepcopy(ui_presets) if isinstance(ui_presets, list) else []
        utilities = [] if "presets" in payload or "ui_presets" in payload else payload.get("utility_presets", [])
        for entry in utilities if isinstance(utilities, list) else []:
            if not _utility_action(entry):
                continue
            slot = entry.get("id")
            if not isinstance(slot, int) or not 1 <= slot <= MAX_PRESET_SLOTS:
                continue
            while len(ui_presets) < slot:
                ui_presets.append({})
            ui_presets[slot - 1] = deepcopy(entry)
        modes = payload.get("footswitch_modes", [])
        if "presets" not in payload and "ui_presets" not in payload and isinstance(modes, list):
            for index, mode in enumerate(modes[:MAX_PRESET_SLOTS]):
                if mode not in ("release", "momentary"):
                    continue
                while len(ui_presets) <= index:
                    ui_presets.append({})
                ui_presets[index]["footswitchMode"] = mode
        preset_paths = payload.get("preset_paths", payload.get("data", []))
        path_owner = HoustonObject(path=payload.get("path", ""))
        preset_paths = _fill_paths_from_ui(
            path_owner,
            _normalise_slot_paths(path_owner, preset_paths),
            ui_presets,
        )

        known_keys = {
            "name",
            "creation_time",
            "last_save_time",
            "type",
            "path",
            "c1",
            "c2",
            "data",
            "firm_data",
            "notes",
            "tag",
            "color",
            "schema_version",
            "tempo",
            "tempo_source",
            "tempoSource",
            "time_signature_numerator",
            "timeSignatureNumerator",
            "time_signature_denominator",
            "timeSignatureDenominator",
            "count_in_bars",
            "countInBars",
            "recorder",
            "tape",
            "metadata",
            "preset_paths",
            "ui_presets",
            "utility_presets",
            "footswitch_modes",
            "presets",
            "default_preset_slot",
            "defaultPresetSlot",
            "deleted_slots",
            "deletedSlots",
            "createdAt",
            "created_at",
            "relativePath",
            "id",
            "presetCount",
            "extra",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        return cls(
            name=str(payload.get("name") or "New Song"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "Song"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            notes=str(payload.get("notes") or ""),
            tag=str(payload.get("tag", metadata.get("tag", ""))),
            color=str(payload.get("color") or metadata.get("color", DEFAULT_COLOR)),
            tempo=payload.get("tempo"),
            tempo_source=payload.get("tempo_source", payload.get("tempoSource", "")),
            time_signature_numerator=payload.get("time_signature_numerator", payload.get("timeSignatureNumerator", 4)),
            time_signature_denominator=payload.get("time_signature_denominator", payload.get("timeSignatureDenominator", 4)),
            count_in_bars=payload.get("count_in_bars", payload.get("countInBars", 1)),
            recorder=payload.get("recorder", payload.get("tape", {})),
            schema_version=str(payload.get("schema_version") or CURRENT_SCHEMA_VERSION),
            metadata=metadata,
            preset_paths=preset_paths,
            ui_presets=ui_presets,
            default_preset_slot=payload.get("default_preset_slot", payload.get("defaultPresetSlot", metadata.get("default_preset_slot", 1))),
            deleted_slots=payload.get("deleted_slots", payload.get("deletedSlots", metadata.get("deleted_slots", []))),
            extra=extra,
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise the compact schema-3 song document."""
        self._sync_preset_references()
        payload: dict[str, Any] = {
            "name": self.name,
            "id": self.song_id,
            "created_at": self.created_at,
            "type": "Song",
            "color": self.color,
            "schema_version": CURRENT_SCHEMA_VERSION,
            "data": self._storage_slot_references(),
            "default_preset_slot": self.default_preset_slot,
        }
        modes = [entry.get("footswitchMode", "press") for entry in self.ui_presets]
        if any(mode != "press" for mode in modes):
            payload["footswitch_modes"] = modes
        utilities = [deepcopy(entry) for entry in self.ui_presets if _utility_action(entry)]
        if utilities:
            payload["utility_presets"] = utilities
        if self.notes:
            payload["notes"] = self.notes
        if self.tag:
            payload["tag"] = self.tag
        if self.tempo is not None:
            payload["tempo"] = self.tempo
            payload["tempo_source"] = self.tempo_source
        if self.time_signature_numerator != 4:
            payload["time_signature_numerator"] = self.time_signature_numerator
        if self.time_signature_denominator != 4:
            payload["time_signature_denominator"] = self.time_signature_denominator
        if self.count_in_bars != 1:
            payload["count_in_bars"] = self.count_in_bars
        if self.recorder:
            payload["recorder"] = deepcopy(self.recorder)
        if self.deleted_slots:
            payload["deleted_slots"] = list(self.deleted_slots)
        metadata = _compact_metadata(self.metadata)
        if metadata:
            payload["metadata"] = metadata
        for key, value in self.extra.items():
            if key not in payload and value not in (None, "", [], {}):
                payload[str(key)] = deepcopy(value)
        return payload

    def to_library_dict(
        self,
        *,
        preset_summaries: dict[str, dict[str, Any] | None] | None = None,
    ) -> dict[str, Any]:
        """Hydrate schema 3.0 for song managers without duplicating storage."""
        # The caller may share summaries across one library request. Never
        # retain them across requests: preset edits/deletions must be visible
        # on the next read, including edits made outside Houston.
        if preset_summaries is None:
            preset_summaries = {}
        payload = self.to_dict()
        slot_paths = self._slot_paths_for_merge()
        preset_payloads: list[dict[str, Any] | None] = []
        for path in slot_paths:
            if not _clean_text(path):
                preset_payloads.append(None)
                continue
            if path not in preset_summaries:
                try:
                    preset_summaries[path] = _load_slot_object(path).to_summary_dict()
                except Exception:
                    preset_summaries[path] = None
            preset_payloads.append(preset_summaries[path])
        ui_presets = _normalise_ui_presets(
            [entry if _utility_action(entry) else {"footswitchMode": entry.get("footswitchMode")} for entry in self.ui_presets],
            slot_paths,
            preset_payloads=preset_payloads,
            pad=False,
        )
        relative_path = self._canonical_json_path(self.path).name if self.path else ""
        payload.update(
            {
                "path": str(self.path or ""),
                "relative_path": relative_path,
                "relativePath": relative_path,
                "createdAt": self.created_at,
                "preset_paths": list(slot_paths),
                "ui_presets": deepcopy(ui_presets),
                "presets": deepcopy(ui_presets),
                "defaultPresetSlot": self.default_preset_slot,
                "deletedSlots": list(self.deleted_slots),
                "presetCount": self.preset_count,
                "tempo": self.tempo,
                "tempoSource": self.tempo_source,
                "timeSignatureNumerator": self.time_signature_numerator,
                "timeSignatureDenominator": self.time_signature_denominator,
                "countInBars": self.count_in_bars,
                "recorder": deepcopy(self.recorder),
                # Compatibility alias for the current Jam client. Storage has
                # one canonical `recorder` field; hydrated clients may migrate
                # from the former `tape` name without duplicating audio.
                "tape": deepcopy(self.recorder) if self.recorder else None,
            }
        )
        return payload

    def merge(self, include_missing: bool = True, max_depth: int = 20) -> dict[str, Any]:
        """Flatten this song and resolve slot-aligned merged preset payloads."""
        self._sync_preset_references()
        merged = super().merge(include_missing=include_missing, max_depth=max_depth)
        flattened_firm_data = list(merged.get("firm_data") or [])

        slot_paths = self._slot_paths_for_merge()
        slot_paths.extend("" for _ in range(MAX_PRESET_SLOTS - len(slot_paths)))
        slot_paths = slot_paths[:MAX_PRESET_SLOTS]

        cache: dict[str, dict[str, Any] | None] = {}
        preset_payloads: list[dict[str, Any] | None] = []
        missing_preset_slots: list[int] = []
        for slot_index, path in enumerate(slot_paths, start=1):
            preset_payload = self._load_slot_preset(
                path,
                include_missing=include_missing,
                max_depth=max_depth,
                cache=cache,
            )
            preset_payloads.append(preset_payload)
            if path and preset_payload is None:
                missing_preset_slots.append(slot_index)

        ui_presets = _normalise_ui_presets(
            self.ui_presets,
            slot_paths,
            preset_payloads=preset_payloads,
            pad=True,
        )
        default_slot = _resolve_default_slot(self.default_preset_slot, self.deleted_slots)
        preset_slots: list[dict[str, Any]] = []
        for index in range(MAX_PRESET_SLOTS):
            summary = deepcopy(ui_presets[index])
            entry: dict[str, Any] = {
                "id": index + 1,
                "deleted": (index + 1) in self.deleted_slots,
                "summary": summary,
                "preset": deepcopy(preset_payloads[index]) if isinstance(preset_payloads[index], dict) else None,
            }
            if slot_paths[index]:
                entry["path"] = slot_paths[index]
            preset_slots.append(entry)

        default_preset = preset_slots[default_slot - 1]["preset"] if default_slot <= len(preset_slots) else None
        merged["notes"] = self.notes
        merged["tag"] = self.tag
        merged["color"] = self.color
        merged["schema_version"] = self.schema_version
        merged["tempo"] = self.tempo
        merged["tempo_source"] = self.tempo_source
        merged["tempoSource"] = self.tempo_source
        merged["time_signature_numerator"] = self.time_signature_numerator
        merged["timeSignatureNumerator"] = self.time_signature_numerator
        merged["time_signature_denominator"] = self.time_signature_denominator
        merged["timeSignatureDenominator"] = self.time_signature_denominator
        merged["count_in_bars"] = self.count_in_bars
        merged["countInBars"] = self.count_in_bars
        merged["recorder"] = deepcopy(self.recorder)
        merged["tape"] = deepcopy(self.recorder) if self.recorder else None
        merged["metadata"] = deepcopy(self.metadata)
        merged["preset_paths"] = list(slot_paths)
        merged["ui_presets"] = deepcopy(ui_presets)
        merged["presets"] = deepcopy(ui_presets)
        merged["preset_slots"] = preset_slots
        merged["default_preset_slot"] = default_slot
        merged["defaultPresetSlot"] = default_slot
        merged["deleted_slots"] = list(self.deleted_slots)
        merged["deletedSlots"] = list(self.deleted_slots)
        merged["presetCount"] = self.preset_count
        merged["id"] = self.song_id
        merged["createdAt"] = self.created_at
        merged["firm_data_fragments"] = deepcopy(flattened_firm_data)
        if include_missing:
            merged["missing_preset_slots"] = missing_preset_slots

        if isinstance(default_preset, dict):
            merged["default_preset"] = deepcopy(default_preset)
            merged["firm_data"] = deepcopy(default_preset.get("firm_data")) or None
        else:
            merged["firm_data"] = None

        return merged

"""HoustonObject type for complete performance-ready preset documents."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
import json
from pathlib import Path
from re import sub
from typing import Any, Iterable

from .base._acp_common import _clean_text, _clamp_float, _coerce_bool, _coerce_byte
from .base._route_common import AUDIO_ROUTE_FIELDS, AudioRouteObject
from .base.firmware import Firmware
from .base.iov import DEFAULT_OUTPUT_BASE_PAIR, IOV, _normalise_output_base_pair
from .base.loops import Loops
from .base.mixer import Mixer
from .base.route_contract import (
    normalise_full_route, normalise_route_slots, normalise_virtual_route,
    normalise_physical_order, physical_order_fields, physical_order_from_slots,
)
from .base.color import normalise_preset_color
from .base.lib.real_config import RealConfig
from .base.lib.virtual_config import VirtualConfig
from .base.lib.pytarix.models.nasa import HoustonObject


DEFAULT_COLOR = "#52525B"
CURRENT_SCHEMA_VERSION = "2.0"
ROUTE_UI_STATE_KEYS = {
    "buses_swapped",
    "bus_input_routing",
    "bus_input_assignments",
    "bus_output_routing",
    "iov_output_base_pair",
    "output_base_pair",
    "bus_inputs_enabled",
    "l1_hardware_enabled",
    "virtual_slot_pos",
    "virtual_loop_1_floating_bus",
    "virtual_loop_1_enabled",
    "virtual_loop_2_enabled",
    "virtual_loop_positions",
}
ROUTE_METADATA_KEYS = {
    "buses_swapped",
    "bus_input_routing",
    "bus_input_assignments",
    "bus_output_routing",
    "iov_output_base_pair",
    "output_base_pair",
    "bus_inputs_enabled",
    "l1_hardware_enabled",
    "virtual_slot_pos",
}
RECONSTRUCTABLE_ROUTE_UI_STATE_KEYS = {
    "bus_input_routing",
    "bus_input_assignments",
    "bus_output_routing",
    "iov_output_base_pair",
    "output_base_pair",
    "bus_inputs_enabled",
    "virtual_loop_1_enabled",
    "virtual_loop_2_enabled",
    "virtual_loop_positions",
}
RECONSTRUCTABLE_ROUTE_METADATA_KEYS = {
    "bus_input_routing",
    "bus_input_assignments",
    "bus_output_routing",
    "iov_output_base_pair",
    "output_base_pair",
    "bus_inputs_enabled",
}

VIRTUAL_POSITION_NAMES = (None, "A-pre", "A-mid", "A-post", "B-pre", "B-mid", "B-post")


def _virtual_route_from_payload(payload: Any) -> tuple[int, int] | None:
    """Read explicit independent positions without inferring legacy relay anchors."""
    if not isinstance(payload, dict):
        return None
    for key in ("virtual_route", "virtualRoute"):
        if payload.get(key) is not None:
            return normalise_virtual_route(payload[key])
    for key in ("route_state", "routeState", "data"):
        nested = payload.get(key)
        if isinstance(nested, dict):
            route = _virtual_route_from_payload(nested)
            if route is not None:
                return route
    return None



def _physical_order_from_payload(payload: Any):
    if not isinstance(payload, dict):
        return None
    for key in ("physical_order", "physicalOrder"):
        if payload.get(key) is not None:
            return normalise_physical_order(payload[key])
    for key in ("route_state", "routeState", "data"):
        order = _physical_order_from_payload(payload.get(key))
        if order is not None:
            return order
    return None


def _physical_order_from_buses(bus_a: Any, bus_b: Any):
    positions = []
    for entries, capacity in ((bus_a, 5), (bus_b, 3)):
        slots = [0] * capacity
        for index, entry in enumerate(_normalise_bus_entries(entries)):
            metadata = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
            position = int(metadata.get("slot_index", index))
            loop = _extract_loop_number(entry.get("loop_id"))
            if loop is None:
                continue
            if not 0 <= position < capacity or slots[position]:
                raise ValueError("Invalid physical loop position in preset.")
            slots[position] = loop
        positions.append(slots)
    return physical_order_from_slots(*positions)

def _virtual_route_from_metadata(metadata: dict[str, Any]) -> tuple[int, int] | None:
    positions = _metadata_ui_state(metadata).get("virtual_loop_positions")
    if not isinstance(positions, dict):
        return None
    values = []
    for loop in ("1", "2"):
        position = positions.get(loop)
        if position not in VIRTUAL_POSITION_NAMES:
            raise ValueError(f"Invalid virtual loop insertion position: {position!r}.")
        values.append(VIRTUAL_POSITION_NAMES.index(position))
    return values[0], values[1]


def _dedupe_preserve_order(values: Iterable[str]) -> list[str]:
    """Deduplicate strings while preserving input order."""
    output: list[str] = []
    seen: set[str] = set()
    for raw_value in values:
        value = _clean_text(raw_value)
        if not value or value in seen:
            continue
        seen.add(value)
        output.append(value)
    return output


def _slug(value: Any, fallback: str = "preset") -> str:
    """Build one filesystem-safe slug token."""
    text = sub(r"[^a-zA-Z0-9]+", "-", str(value or "").strip().lower())
    text = sub(r"-{2,}", "-", text).strip("-")
    return text or fallback


def _extract_loop_number(loop_id: Any) -> int | None:
    """Extract one loop number from tokens like `L1`, `A2`, or `loop-3`."""
    text = _clean_text(loop_id)
    if not text:
        return None
    digits = "".join(char for char in text if char.isdigit())
    if not digits:
        return None
    try:
        loop_number = int(digits)
    except (TypeError, ValueError):
        return None
    if 1 <= loop_number <= 5:
        return loop_number
    return None


def _normalise_bus_entries(source: Any) -> list[dict[str, Any]]:
    """Normalise one bus slot payload from preset `extra` data."""
    if not isinstance(source, list):
        return []
    return [deepcopy(entry) for entry in source if isinstance(entry, dict)]


def _normalise_tags(source: Any) -> list[str]:
    """Normalise one tag payload into a clean string list."""
    if source is None:
        return []
    if isinstance(source, str):
        compact = source.replace("|", ",").replace(";", ",")
        return _dedupe_preserve_order(token.strip() for token in compact.split(","))
    if isinstance(source, (list, tuple, set)):
        return _dedupe_preserve_order(str(item).strip() for item in source)
    return []


def _normalise_midi_address(value: Any) -> str:
    """Normalise one channel-less preset receive address from `midi/map.md`."""
    text = _clean_text(value).replace(".", ",")
    left, separator, right = text.partition(",")
    if not separator:
        return ""
    try:
        controller = int(left.strip())
        midi_value = int(right.strip())
    except (TypeError, ValueError):
        return ""
    if not (0 <= controller <= 127 and 0 <= midi_value <= 127):
        return ""
    return f"{controller},{midi_value}"


def _normalise_midi_out_entry(value: Any) -> str:
    """Normalise compact `channel,program` or `channel,controller,value` MIDI."""
    if isinstance(value, dict):
        channel = value.get("channel", value.get("ch"))
        controller = value.get("control_change", value.get("controlChange", value.get("cc")))
        program = value.get("program_change", value.get("programChange", value.get("pc")))
        kind = str(value.get("type") or "").strip().lower()
        if kind and kind not in {"cc", "pc"}:
            return ""
        if kind == "cc" and controller in (None, "", "None", "none"):
            return ""
        if kind == "pc":
            controller = None
        values = [channel, program] if controller in (None, "", "None", "none") else [channel, controller, program]
    elif isinstance(value, str):
        text = value.strip()
        prefix, separator, remainder = text.partition(":")
        if separator and prefix.strip().upper() in {"PC", "CC"}:
            text = remainder
        values = [part.strip() for part in text.replace(" ", ",").split(",") if part.strip()]
        if separator and prefix.strip().upper() in {"PC", "CC"} and len(values) != (2 if prefix.strip().upper() == "PC" else 3):
            return ""
    elif isinstance(value, (list, tuple)):
        values = list(value)
    else:
        return ""

    if len(values) not in (2, 3):
        return ""
    try:
        numbers = [int(item) for item in values]
    except (TypeError, ValueError):
        return ""
    if not (1 <= numbers[0] <= 16) or any(not 0 <= item <= 127 for item in numbers[1:]):
        return ""
    return ",".join(str(item) for item in numbers)


def _normalise_midi_out(source: Any) -> list[str]:
    """Normalise one ordered, low-density preset MIDI output list."""
    if isinstance(source, (str, dict, tuple)):
        source = [source]
    if not isinstance(source, list):
        return []
    output: list[str] = []
    for value in source:
        entry = _normalise_midi_out_entry(value)
        if entry:
            output.append(entry)
    return output


def _legacy_midi_out(metadata: dict[str, Any], payload: dict[str, Any], midi: dict[str, Any]) -> list[str]:
    """Extract schema-1 preset-editor MIDI rows into compact schema-2 entries."""
    ui_state = _metadata_ui_state(metadata)
    page = (
        ui_state.get("midi_send_page")
        if isinstance(ui_state.get("midi_send_page"), dict)
        else metadata.get("midi_send_page")
        if isinstance(metadata.get("midi_send_page"), dict)
        else payload.get("midi_send_page")
        if isinstance(payload.get("midi_send_page"), dict)
        else {}
    )
    messages = page.get("messages") if isinstance(page.get("messages"), list) else None
    if messages is not None:
        return _normalise_midi_out(messages)
    for candidate in (page, midi):
        entry = _normalise_midi_out_entry(candidate)
        if entry:
            return [entry]
    return []


def _normalise_preset_midi(
    source: Any,
    *,
    metadata: dict[str, Any] | None = None,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build the single schema-2 receive/send MIDI source of truth."""
    midi = deepcopy(source) if isinstance(source, dict) else {}
    owner_payload = payload if isinstance(payload, dict) else {}
    owner_metadata = metadata if isinstance(metadata, dict) else {}
    address = _normalise_midi_address(
        midi.get("midi_address", midi.get("midiAddress", owner_payload.get("midi_address", "")))
    )
    midi_out = _normalise_midi_out(midi.get("midi_out", midi.get("midiOut", [])))
    if "midi_out" not in midi and "midiOut" not in midi:
        midi_out = _legacy_midi_out(owner_metadata, owner_payload, midi)
    return {"midi_address": address, "midi_out": midi_out}


def _midi_send_page_from_compact(source: Any) -> dict[str, Any]:
    """Hydrate compact MIDI output strings for the existing preset editor."""
    messages: list[dict[str, str]] = []
    for entry in _normalise_midi_out(source):
        values = entry.split(",")
        messages.append(
            {
                "type": "cc" if len(values) == 3 else "pc",
                "channel": values[0],
                "control_change": values[1] if len(values) == 3 else "",
                "program_change": values[-1],
            }
        )
    first = messages[0] if messages else {"channel": "", "control_change": "", "program_change": ""}
    return {
        "channel": first["channel"] or "None",
        "control_change": first["control_change"] or "None",
        "program_change": first["program_change"] or "None",
        "messages": messages,
    }


def _normalise_optional_path(owner: HoustonObject, value: Any) -> str:
    """Normalise one optional dependency path."""
    if not _clean_text(value):
        return ""
    return owner._normalise_path_value(value)


def _normalise_path_list(owner: HoustonObject, source: Any) -> list[str]:
    """Normalise one list of dependency paths."""
    if source is None:
        return []
    if isinstance(source, (str, bytes)):
        source = [source]
    if not isinstance(source, (list, tuple, set)):
        return []
    return _dedupe_preserve_order(_normalise_optional_path(owner, value) for value in source)


def _dependency_paths_from_data(owner: HoustonObject, source: Any) -> dict[str, Any]:
    """Classify schema-2 `data` references into the runtime dependency fields."""
    references = owner._normalise_data_references(source)
    resolved: dict[str, Any] = {
        "firmware_path": "",
        "iov_path": "",
        "loops_path": "",
        "mixer_path": "",
        "real_config_path": "",
        "virtual_config_paths": [],
    }
    for reference in references:
        path = Path(reference)
        name = path.name.lower()
        if name == "firmware.json":
            resolved["firmware_path"] = reference
        elif name == "iov.json":
            resolved["iov_path"] = reference
        elif name == "loops.json":
            resolved["loops_path"] = reference
        elif name == "mixer.json":
            resolved["mixer_path"] = reference
        elif name == "real-config.json":
            resolved["real_config_path"] = reference
        elif name.startswith("virtual-"):
            resolved["virtual_config_paths"].append(reference)
    return resolved


def _relative_dependency_paths(owner: HoustonObject) -> list[str]:
    """Render canonical runtime dependencies relative to the preset bundle."""
    owner._sync_dependency_references()
    base_dir = owner._canonical_json_path(owner.path).parent if owner.path else None
    output: list[str] = []
    for reference in owner.data:
        path = Path(reference)
        name = path.name.lower()
        if "footswitch" in name or name in {"iov.json", "loops.json", "misc.json"}:
            continue
        if base_dir is not None:
            try:
                output.append(path.resolve().relative_to(base_dir.resolve()).as_posix())
                continue
            except Exception:
                pass
        output.append(str(path))
    return _dedupe_preserve_order(output)


def _preset_data_root(owner: HoustonObject) -> Path | None:
    """Resolve the Houston data root from one preset bundle path."""
    if not owner.path:
        return None
    path = owner._canonical_json_path(owner.path)
    for parent in path.parents:
        if parent.name.lower() == "presets":
            return parent.parent
    return None


def _same_path(left: Any, right: Any) -> bool:
    """Compare two possibly-relative filesystem paths."""
    if not _clean_text(left) or not _clean_text(right):
        return False
    try:
        return Path(str(left)).expanduser().resolve() == Path(str(right)).expanduser().resolve()
    except Exception:
        return str(left).replace("\\", "/") == str(right).replace("\\", "/")


def _mapped_preset_midi_address(owner: HoustonObject) -> str:
    """Resolve this preset's current channel-less address from `midi/map.md`."""
    data_root = _preset_data_root(owner)
    if data_root is None:
        return ""
    try:
        from backend.midi_map import generate_midi_map_entries

        entries = [
            entry
            for entry in generate_midi_map_entries(data_root)
            if entry.message_type == "cc" and entry.target_type == "preset"
        ]
    except Exception:
        return ""
    path_matches = [entry for entry in entries if _same_path(entry.target_path, owner.path)]
    if len(path_matches) == 1:
        return path_matches[0].address
    name_matches = [entry for entry in entries if entry.target_name == owner.name]
    return name_matches[0].address if len(name_matches) == 1 else ""


def _normalise_route_defaults(source: Any) -> dict[str, Any]:
    """Normalise one optional route command default mapping."""
    defaults = dict(source) if isinstance(source, dict) else {}
    return {
        "dest_id": _coerce_byte(defaults.get("dest_id", 0x01)),
        "seq": _coerce_byte(defaults.get("seq", 0)),
        "ack_required": _coerce_bool(defaults.get("ack_required", True), default=True),
        "cobs": _coerce_bool(defaults.get("cobs", True), default=True),
    }


def _normalise_virtual_stack(source: Any) -> list[dict[str, Any]]:
    """Normalise one embedded virtual-stack payload."""
    if source is None:
        return []
    if hasattr(source, "to_list") and callable(source.to_list):
        try:
            source = source.to_list()
        except Exception:
            source = []
    elif isinstance(source, dict):
        if isinstance(source.get("pedals"), list):
            source = source["pedals"]
        elif isinstance(source.get("virtual_stack"), list):
            source = source["virtual_stack"]
        else:
            source = []

    if not isinstance(source, list):
        return []
    return [deepcopy(entry) for entry in source if isinstance(entry, dict)]


def _normalise_virtual_stacks(source: Any) -> dict[str, list[dict[str, Any]]]:
    """Normalise one embedded multi-stack payload."""
    if not isinstance(source, dict):
        return {}

    stacks: dict[str, list[dict[str, Any]]] = {}
    for raw_stack_id, raw_stack in source.items():
        stack_id = _clean_text(raw_stack_id).lower() or "primary"
        stacks[stack_id] = _normalise_virtual_stack(raw_stack)
    return stacks


def _metadata_ui_state(source: Any) -> dict[str, Any]:
    """Return a mutable `metadata.ui_state` mapping when present."""
    if not isinstance(source, dict):
        return {}
    ui_state = source.get("ui_state")
    return ui_state if isinstance(ui_state, dict) else {}


def _normalise_mixer_snapshot(source: Any) -> dict[str, Any]:
    """Normalise one embedded mixer payload."""
    if source is None:
        return {}
    if isinstance(source, Mixer):
        return source.to_dict()
    if hasattr(source, "to_dict") and callable(source.to_dict):
        try:
            payload = source.to_dict()
        except Exception:
            payload = {}
        return deepcopy(payload) if isinstance(payload, dict) else {}
    if isinstance(source, dict):
        return deepcopy(source)
    if isinstance(source, list):
        return Mixer.from_dict({"channels": source}).to_dict()
    return {}


def _extract_route_payload(entry: Any) -> dict[str, int]:
    """Extract a direct route-state payload from one value."""
    if not isinstance(entry, dict):
        return {}
    route_payload: dict[str, int] = {}
    for field_name in AUDIO_ROUTE_FIELDS:
        if field_name in entry and entry[field_name] is not None:
            route_payload[field_name] = (
                normalise_route_slots(entry[field_name], allow_no_change=True)
                if field_name == "route_slots"
                else _coerce_byte(entry[field_name])
            )
    return route_payload


@dataclass
class Preset(HoustonObject):
    """HoustonObject-backed preset aggregator spanning route, mixer, and virtual state."""

    type: str = "Preset"
    description: str = ""
    tag: str = ""
    tags: list[str] = field(default_factory=list)
    tempo: float = 120.0
    volume: float = 75.0
    color: str = DEFAULT_COLOR
    schema_version: str = CURRENT_SCHEMA_VERSION
    snapshot_info: dict[str, Any] = field(default_factory=dict)
    metadata: dict[str, Any] = field(default_factory=dict)
    midi: dict[str, Any] = field(default_factory=dict)
    route_command_defaults: dict[str, Any] = field(default_factory=dict)
    firmware_path: str = ""
    iov_path: str = ""
    loops_path: str = ""
    mixer_path: str = ""
    real_config_path: str = ""
    virtual_config_paths: list[str] = field(default_factory=list)
    footswitch_paths: list[str] = field(default_factory=list)
    virtual_stack: list[dict[str, Any]] = field(default_factory=list)
    virtual_stacks: dict[str, list[dict[str, Any]]] = field(default_factory=dict)
    mixer: dict[str, Any] = field(default_factory=dict)
    bus_state: str = ""
    route_iov: int | None = None
    route_slots: int | None = None
    route_misc: int | None = None
    virtual_route: tuple[int, int] | None = None
    physical_order: tuple[tuple[int, ...], tuple[int, ...]] | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        super().__post_init__()
        self.type = "Preset"
        self.description = str(self.description or "").strip()
        self.tag = str(self.tag or "").strip()
        self.tags = _normalise_tags(self.tags or self.tag)
        missing_tags = [tag for tag in _normalise_tags(self.tag) if tag not in self.tags]
        self.tags = missing_tags + self.tags
        self.tag = self.tags[0] if self.tags else self.tag
        self.tempo = _clamp_float(self.tempo, 20.0, 400.0, fallback=120.0)
        self.volume = _clamp_float(self.volume, 0.0, 100.0, fallback=75.0)
        self.color = normalise_preset_color(self.color, DEFAULT_COLOR)
        self.schema_version = CURRENT_SCHEMA_VERSION
        self.snapshot_info = deepcopy(self.snapshot_info) if isinstance(self.snapshot_info, dict) else {}
        self.metadata = deepcopy(self.metadata) if isinstance(self.metadata, dict) else {}
        self.midi = _normalise_preset_midi(self.midi, metadata=self.metadata)
        self.route_command_defaults = _normalise_route_defaults(self.route_command_defaults)
        self.firmware_path = _normalise_optional_path(self, self.firmware_path)
        self.iov_path = _normalise_optional_path(self, self.iov_path)
        self.loops_path = _normalise_optional_path(self, self.loops_path)
        self.mixer_path = _normalise_optional_path(self, self.mixer_path)
        self.real_config_path = _normalise_optional_path(self, self.real_config_path)
        self.virtual_config_paths = _normalise_path_list(self, self.virtual_config_paths)
        self.footswitch_paths = _normalise_path_list(self, self.footswitch_paths)
        self.virtual_stack = _normalise_virtual_stack(self.virtual_stack)
        self.virtual_stacks = _normalise_virtual_stacks(self.virtual_stacks)
        if self.virtual_stack and "primary" not in self.virtual_stacks:
            self.virtual_stacks["primary"] = deepcopy(self.virtual_stack)
        ui_state = _metadata_ui_state(self.metadata)
        legacy_secondary_stack = _normalise_virtual_stack(ui_state.get("virtual_loop_2_stack"))
        if legacy_secondary_stack and "secondary" not in self.virtual_stacks:
            self.virtual_stacks["secondary"] = deepcopy(legacy_secondary_stack)
        self.mixer = _normalise_mixer_snapshot(self.mixer)
        self.bus_state = self._normalise_bus_state(self.bus_state)
        self.route_iov = None if self.route_iov is None else _coerce_byte(self.route_iov)
        self.route_slots = (
            None
            if self.route_slots is None
            else normalise_route_slots(self.route_slots, allow_no_change=True)
        )
        self.route_misc = None if self.route_misc is None else _coerce_byte(self.route_misc)
        self.virtual_route = normalise_virtual_route(self.virtual_route)
        self.physical_order = normalise_physical_order(self.physical_order)
        self.extra = deepcopy(self.extra) if isinstance(self.extra, dict) else {}
        self._sync_dependency_references()

    @staticmethod
    def _normalise_bus_state(value: Any) -> str:
        """Validate one optional legacy `bus_state` slot string."""
        text = _clean_text(value)
        if not text:
            return ""
        try:
            decoded = Loops.from_dict({"slot_string": text})
        except Exception:
            return ""
        return decoded.slot_string

    def _sync_dependency_references(self) -> None:
        """Keep `data` aligned with the explicit dependency path fields."""
        route_dependency_names = {"iov.json", "loops.json", "misc.json", "firmware.json"}
        references: list[Any] = []
        for value in self.data:
            text = _clean_text(value)
            if not text:
                continue
            dependency_name = Path(text).name.lower()
            if dependency_name in route_dependency_names or "footswitch" in dependency_name:
                continue
            references.append(text)
        references.extend(
            [
                self.firmware_path,
                self.iov_path,
                self.loops_path,
                self.mixer_path,
                self.real_config_path,
            ]
        )
        references.extend(self.virtual_config_paths)
        self.data = self._normalise_data_references(_dedupe_preserve_order(str(value) for value in references))

    @staticmethod
    def _presets_root(target: Path) -> Path | None:
        """Find the nearest ancestor directory named `presets`."""
        for parent in target.parents:
            if parent.name.lower() == "presets":
                return parent
        return None

    @staticmethod
    def _canonical_preset_path(target: Path) -> Path:
        """Canonicalise one preset file path to `<preset-dir>/preset.json`."""
        resolved = target.resolve()
        if resolved.name.lower() == "preset.json":
            return resolved
        if resolved.suffix.lower() == ".json":
            return (resolved.with_suffix("") / "preset.json").resolve()
        return (resolved / "preset.json").resolve()

    def _dependency_path(
        self,
        folder: str,
        token: str,
        *,
        target: Path | None = None,
    ) -> Path:
        """Build one deterministic dependency path within the preset bundle."""
        if target is None:
            if self.path:
                target = self._canonical_preset_path(self._canonical_json_path(self.path))
            else:
                target = self._canonical_preset_path((Path.cwd() / "preset.json").resolve())
        preset_dir = self._canonical_preset_path(target).parent
        if str(folder or "").strip().lower() in {"fw", "firmware", "iov", "loops"}:
            preset_dir = preset_dir / "fw"
        filename = f"{_slug(token, fallback='object')}.json"
        return (preset_dir / filename).resolve()

    @staticmethod
    def _parse_channel(value: Any) -> int | None:
        """Parse one UI channel selector into 1 or 2 when valid."""
        try:
            parsed = int(value)
        except (TypeError, ValueError):
            return None
        return parsed if parsed in (1, 2) else None

    @staticmethod
    def _parse_output_channel(value: Any) -> int | str | None:
        """Parse one UI output selector into 1, 2, or MIX when valid."""
        if isinstance(value, str) and _clean_text(value).upper() == "MIX":
            return "MIX"
        return Preset._parse_channel(value)

    def _iov_payload_from_metadata(
        self,
        metadata: dict[str, Any],
        *,
        dual_input_legacy: bool = False,
    ) -> dict[str, Any]:
        """Derive IOV-addressable route fields from legacy metadata/ui-state routing."""
        resolved_metadata = metadata if isinstance(metadata, dict) else {}
        ui_state = _metadata_ui_state(resolved_metadata)

        stored_routing = (
            ui_state.get("bus_input_routing")
            if isinstance(ui_state.get("bus_input_routing"), dict)
            else ui_state.get("bus_input_assignments")
            if isinstance(ui_state.get("bus_input_assignments"), dict)
            else resolved_metadata.get("bus_input_routing")
            if isinstance(resolved_metadata.get("bus_input_routing"), dict)
            else resolved_metadata.get("bus_input_assignments")
            if isinstance(resolved_metadata.get("bus_input_assignments"), dict)
            else {}
        )
        routing_a = self._parse_channel(stored_routing.get("A"))
        routing_b = self._parse_channel(stored_routing.get("B"))

        buses_swapped = (
            ui_state.get("buses_swapped") is True
            or resolved_metadata.get("buses_swapped") is True
        )

        if routing_a is not None and routing_b is not None:
            bus_a_input = routing_a
            bus_b_input = routing_b
        elif dual_input_legacy:
            bus_a_input = 2 if buses_swapped else 1
            bus_b_input = 1 if buses_swapped else 2
        else:
            stored_bus_inputs = (
                ui_state.get("bus_inputs_enabled")
                if isinstance(ui_state.get("bus_inputs_enabled"), dict)
                else resolved_metadata.get("bus_inputs_enabled")
                if isinstance(resolved_metadata.get("bus_inputs_enabled"), dict)
                else {}
            )
            a_enabled = bool(stored_bus_inputs.get("A", True))
            b_enabled = bool(stored_bus_inputs.get("B", True))
            if a_enabled and not b_enabled:
                bus_a_input = 1
                bus_b_input = 1
            elif not a_enabled and b_enabled:
                bus_a_input = 2
                bus_b_input = 2
            elif a_enabled and b_enabled:
                bus_a_input = 2 if buses_swapped else 1
                bus_b_input = 1 if buses_swapped else 2
            else:
                bus_a_input = 1
                bus_b_input = 2

        stored_output_routing = (
            ui_state.get("bus_output_routing")
            if isinstance(ui_state.get("bus_output_routing"), dict)
            else resolved_metadata.get("bus_output_routing")
            if isinstance(resolved_metadata.get("bus_output_routing"), dict)
            else {}
        )
        bus_a_output = self._parse_output_channel(stored_output_routing.get("A")) or 1
        bus_b_output = self._parse_output_channel(stored_output_routing.get("B")) or 2
        output_base_pair = _normalise_output_base_pair(
            ui_state.get(
                "iov_output_base_pair",
                ui_state.get(
                    "output_base_pair",
                    resolved_metadata.get(
                        "iov_output_base_pair",
                        resolved_metadata.get("output_base_pair", DEFAULT_OUTPUT_BASE_PAIR),
                    ),
                ),
            ),
        )

        virtual_loop_1_enabled = _coerce_bool(ui_state.get("virtual_loop_1_enabled", False), default=False)
        virtual_loop_2_enabled = _coerce_bool(ui_state.get("virtual_loop_2_enabled", False), default=False)

        return {
            "bus_a_input": bus_a_input,
            "bus_b_input": bus_b_input,
            "bus_a_output": bus_a_output,
            "bus_b_output": bus_b_output,
            "output_base_pair": output_base_pair,
            "v1_bypass": not virtual_loop_1_enabled,
            "v2_bypass": not virtual_loop_2_enabled,
            "v1_l1_complement": False,
        }

    @staticmethod
    def _strip_route_ui_state(metadata: dict[str, Any]) -> None:
        """Remove persisted route/ui-state keys now represented in route bytes."""
        if not isinstance(metadata, dict):
            return
        ui_state = _metadata_ui_state(metadata)
        for key in RECONSTRUCTABLE_ROUTE_UI_STATE_KEYS:
            ui_state.pop(key, None)
        ui_state.pop("virtual_loop_2_stack", None)
        if not ui_state and "ui_state" in metadata:
            metadata.pop("ui_state", None)
        for key in RECONSTRUCTABLE_ROUTE_METADATA_KEYS:
            metadata.pop(key, None)

    @staticmethod
    def _has_route_ui_metadata(metadata: dict[str, Any]) -> bool:
        """Return whether metadata carries route/ui-state values that map to IOV bits."""
        if not isinstance(metadata, dict):
            return False
        ui_state = _metadata_ui_state(metadata)
        if any(key in ui_state for key in ROUTE_UI_STATE_KEYS):
            return True
        if any(key in metadata for key in ROUTE_METADATA_KEYS):
            return True
        return False

    @staticmethod
    def _ui_state_from_route_iov(route_iov: int) -> dict[str, Any]:
        """Reconstruct route-facing `metadata.ui_state` values from one IOV byte."""
        decoded = Firmware.decode_route_iov(route_iov)
        bus_a_input = int(decoded.get("bus_a_input", 1))
        bus_b_input = int(decoded.get("bus_b_input", 1))
        if bus_a_input == 1 and bus_b_input == 1:
            bus_inputs_enabled = {"A": True, "B": False}
        elif bus_a_input == 2 and bus_b_input == 2:
            bus_inputs_enabled = {"A": False, "B": True}
        else:
            bus_inputs_enabled = {"A": True, "B": True}

        def output_value(value: Any) -> int | str:
            if _clean_text(value).upper() == "MIX":
                return "MIX"
            return int(value)

        return {
            "bus_input_routing": {
                "A": bus_a_input,
                "B": bus_b_input,
            },
            "bus_output_routing": {
                "A": output_value(decoded.get("bus_a_output", 1)),
                "B": output_value(decoded.get("bus_b_output", 2)),
            },
            "iov_output_base_pair": _normalise_output_base_pair(
                decoded.get("output_base_pair", DEFAULT_OUTPUT_BASE_PAIR)
            ),
            "bus_inputs_enabled": bus_inputs_enabled,
            "virtual_loop_1_enabled": not bool(decoded.get("v1_bypass", False)),
            "virtual_loop_2_enabled": not bool(decoded.get("v2_bypass", False)),
        }

    @staticmethod
    def _ordered_loop_ids(entries: list[dict[str, Any]]) -> list[int]:
        """Extract ordered unique loop IDs from one bus payload."""
        ordered, _ = Preset._ordered_loop_state(entries)
        return ordered

    @staticmethod
    def _ordered_loop_state(entries: list[dict[str, Any]]) -> tuple[list[int], dict[str, bool]]:
        """Extract ordered loop IDs plus per-loop bypass state from one bus payload."""
        ordered: list[tuple[int, int, bool]] = []
        for index, entry in enumerate(entries):
            metadata = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
            enabled_value = entry.get("enabled", metadata.get("enabled", metadata.get("active", True)))
            bypassed_value = entry.get("bypassed", metadata.get("bypassed", False))
            bypassed = (
                not _coerce_bool(enabled_value, default=True)
                or _coerce_bool(bypassed_value, default=False)
            )
            loop_number = _extract_loop_number(entry.get("loop_id"))
            if loop_number is None:
                continue
            slot_index = metadata.get("slot_index", index)
            try:
                order = int(slot_index)
            except (TypeError, ValueError):
                order = index
            ordered.append((order, loop_number, bypassed))
        ordered.sort(key=lambda item: item[0])

        resolved: list[int] = []
        seen: set[int] = set()
        loop_bypass: dict[str, bool] = {}
        for _, loop_number, bypassed in ordered:
            if loop_number in seen:
                continue
            seen.add(loop_number)
            resolved.append(loop_number)
            loop_bypass[str(loop_number)] = bypassed
        return resolved, loop_bypass

    def _save_dependency(self, document: HoustonObject, path: Path) -> str:
        """Persist one dependency and return its canonical path string."""
        document.path = str(path)
        document.save(path)
        return str(path)

    def _route_state_from_dependency_paths(self) -> dict[str, int]:
        """Resolve route bytes from referenced firmware/legacy route dependencies."""
        if self.path:
            base_dir = self._canonical_json_path(self.path).parent
        else:
            base_dir = None

        payloads: list[dict[str, Any]] = []
        for reference in (self.firmware_path, self.iov_path, self.loops_path):
            text = _clean_text(reference)
            if not text:
                continue
            try:
                dep_path = self._canonical_json_path(text, base=base_dir)
                with open(dep_path, "r", encoding="utf-8") as stream:
                    payload = json.load(stream)
            except Exception:
                continue
            if isinstance(payload, dict):
                payloads.append(payload)

        if not payloads:
            return {}
        try:
            return AudioRouteObject.state_from_sources(payloads, require_complete=False)
        except Exception:
            return {}

    def _firmware_component_payload_from_dependency_paths(self) -> dict[str, Any]:
        """Resolve IOV/loop component fields from referenced firmware dependencies."""
        if self.path:
            base_dir = self._canonical_json_path(self.path).parent
        else:
            base_dir = None

        component_payload: dict[str, Any] = {}
        for reference in (self.firmware_path, self.iov_path, self.loops_path):
            text = _clean_text(reference)
            if not text:
                continue
            try:
                dep_path = self._canonical_json_path(text, base=base_dir)
                with open(dep_path, "r", encoding="utf-8") as stream:
                    payload = json.load(stream)
            except Exception:
                continue
            if not isinstance(payload, dict):
                continue

            component_payload.update(physical_order_fields(_physical_order_from_payload(payload)))
            virtual_route = _virtual_route_from_payload(payload)
            if virtual_route is not None:
                component_payload["virtual_route"] = virtual_route

            payload_type = _clean_text(payload.get("type")).lower()
            component_name = _clean_text(payload.get("component")).lower()
            has_iov_payload = (
                payload_type in {"iov", "firmware"}
                or component_name in {"route_iov", "route_firmware"}
                or any(
                    key in payload
                    for key in (
                        "bus_a_input",
                        "bus_b_input",
                        "bus_a_output",
                        "bus_b_output",
                        "output_base_pair",
                        "iov_output_base_pair",
                        "v1_bypass",
                        "v2_bypass",
                        "route_iov",
                    )
                )
            )
            has_loops_payload = (
                payload_type in {"loops", "firmware"}
                or component_name in {"route_slots", "route_firmware"}
                or any(
                    key in payload
                    for key in (
                        "bus_a_slots",
                        "bus_b_slots",
                        "slot_string",
                        "state_code",
                        "route_slots",
                    )
                )
            )

            if has_iov_payload:
                try:
                    iov = IOV.from_dict(payload)
                    component_payload.update(
                        {
                            "bus_a_input": iov.bus_a_input,
                            "bus_b_input": iov.bus_b_input,
                            "bus_a_output": iov.bus_a_output,
                            "bus_b_output": iov.bus_b_output,
                            "output_base_pair": iov.output_base_pair,
                            "v1_bypass": iov.v1_bypass,
                            "v1_l1_complement": iov.v1_l1_complement,
                            "v2_bypass": iov.v2_bypass,
                            "v2_output_bus": iov.v2_output_bus,
                        }
                    )
                except Exception:
                    pass

            if has_loops_payload:
                try:
                    loops = Loops.from_dict(payload)
                    component_payload.update(
                        {
                            "bus_a_slots": loops.bus_a_slots,
                            "bus_b_slots": loops.bus_b_slots,
                            "preserve_existing_order": loops.preserve_existing_order,
                            "loop_bypass": loops.loop_bypass,
                        }
                    )
                except Exception:
                    pass

        return component_payload

    def _resolved_firmware(
        self,
        *,
        bus_slots_payload: dict[str, Any] | None = None,
        metadata_iov_payload: dict[str, Any] | None = None,
    ) -> Firmware:
        """Resolve the same complete route for legacy recall and normal saves.

        Explicit bytes and referenced firmware remain authoritative. Embedded
        editor buses and I/O metadata fill fields absent from older exports;
        unrelated sibling firmware files are never adopted implicitly.
        """
        metadata = self.metadata if isinstance(self.metadata, dict) else {}
        metadata_route_hints_present = self._has_route_ui_metadata(metadata)
        if metadata_iov_payload is None:
            metadata_iov_payload = self._iov_payload_from_metadata(
                metadata, dual_input_legacy=_coerce_bool(self.extra.get("is_dual_input", False)),
            )
        if bus_slots_payload is None:
            bus_slots_payload = {}
            if "bus_a" in self.extra or "bus_b" in self.extra:
                a_slots, a_bypass = self._ordered_loop_state(_normalise_bus_entries(self.extra.get("bus_a", [])))
                b_slots, b_bypass = self._ordered_loop_state(_normalise_bus_entries(self.extra.get("bus_b", [])))
                bus_slots_payload = {
                    "bus_a_slots": a_slots,
                    "bus_b_slots": [slot for slot in b_slots if slot not in a_slots],
                    "loop_bypass": {**a_bypass, **b_bypass},
                }
        metadata_present = bool(self.metadata and isinstance(self.metadata, dict))
        dependency_route_payload = self._route_state_from_dependency_paths()
        dependency_component_payload = self._firmware_component_payload_from_dependency_paths()
        has_dependency_iov_payload = any(
            key in dependency_component_payload
            for key in (
                "bus_a_input",
                "bus_b_input",
                "bus_a_output",
                "bus_b_output",
                "output_base_pair",
                "v1_bypass",
                "v0_bypass",
                "v2_bypass",
            )
        )
        embedded_route_payload = self._embedded_route_payload()
        try:
            resolved_route_payload = AudioRouteObject.state_from_sources(
                dependency_route_payload,
                embedded_route_payload,
                require_complete=False,
            )
        except Exception:
            resolved_route_payload = dict(dependency_route_payload)
            resolved_route_payload.update(embedded_route_payload)

        firmware_payload: dict[str, Any] = {
            "name": f"{self.name} Firmware",
        }
        firmware_payload.update(dependency_component_payload)
        for field_name in AUDIO_ROUTE_FIELDS:
            if field_name in resolved_route_payload:
                firmware_payload[field_name] = resolved_route_payload[field_name]

        virtual_route = self.virtual_route
        if virtual_route is None:
            virtual_route = _virtual_route_from_metadata(metadata)
        if virtual_route is not None:
            firmware_payload["virtual_route"] = virtual_route

        if self.physical_order is not None:
            firmware_payload["physical_order"] = self.physical_order
        elif firmware_payload.get("virtual_route") is not None:
            # Old Rev-E presets retain full positions in their RealConfig even
            # though their compact route bytes lost bypassed loops and holes.
            if "bus_a" in self.extra or "bus_b" in self.extra:
                firmware_payload["physical_order"] = _physical_order_from_buses(
                    self.extra.get("bus_a", []), self.extra.get("bus_b", []),
                )
            elif "physical_order" not in firmware_payload and self.real_config_path:
                base = self._canonical_json_path(self.path).parent if self.path else None
                path = self._canonical_json_path(self.real_config_path, base=base)
                with open(path, encoding="utf-8") as stream:
                    real_config = json.load(stream)
                if isinstance(real_config.get("assignments"), list):
                    real_config = {
                        f"bus_{bus.lower()}": [
                            {"loop_id": assignment.get("loop"),
                             "metadata": {"slot_index": assignment.get("slot")}}
                            for assignment in real_config["assignments"]
                            if assignment.get("bus") == bus and not assignment.get("fixed")
                        ] for bus in ("A", "B")
                    }
                firmware_payload["physical_order"] = _physical_order_from_buses(
                    real_config.get("bus_a", []), real_config.get("bus_b", []),
                )

        if self.route_slots is not None:
            firmware_payload["route_slots"] = self.route_slots
        if self.route_misc is not None:
            firmware_payload["route_misc"] = self.route_misc
        if self.bus_state:
            firmware_payload["slot_string"] = self.bus_state
        if bus_slots_payload:
            firmware_payload.update(bus_slots_payload)

        if self.route_iov is not None:
            firmware_payload["route_iov"] = self.route_iov
        elif metadata_route_hints_present and not has_dependency_iov_payload:
            firmware_payload.update(metadata_iov_payload)
        elif metadata_present and "route_iov" not in firmware_payload and not has_dependency_iov_payload:
            firmware_payload.update(metadata_iov_payload)

        has_explicit_loop_state = any(
            key in firmware_payload
            for key in (
                "route_slots",
                "slot_string",
                "state_code",
                "bus_a_slots",
                "bus_b_slots",
                "bus_a",
                "bus_b",
                "a_slots",
                "b_slots",
            )
        )
        if not has_explicit_loop_state and not bus_slots_payload:
            firmware_payload["bus_a_slots"] = []
            firmware_payload["bus_b_slots"] = []

        return Firmware.from_dict(firmware_payload)

    def prepare_for_storage(self, path: str | Path | None = None) -> None:
        """Materialise embedded preset state into referenced HoustonObjects."""
        target = self._canonical_preset_path(self._ensure_target_path(path))
        self.path = str(target)
        preset_root = self._presets_root(target)

        metadata = deepcopy(self.metadata) if isinstance(self.metadata, dict) else {}
        if preset_root is None:
            metadata["relative_path"] = target.name
        else:
            metadata["relative_path"] = target.relative_to(preset_root).as_posix()
        metadata["id"] = _slug(target.parent.name or self.name, fallback="preset")

        extra = deepcopy(self.extra) if isinstance(self.extra, dict) else {}
        has_bus_payload = "bus_a" in extra or "bus_b" in extra
        bus_a = _normalise_bus_entries(extra.pop("bus_a", []))
        bus_b = _normalise_bus_entries(extra.pop("bus_b", []))
        dual_input_legacy = _coerce_bool(extra.pop("is_dual_input", False))
        if has_bus_payload and (self.virtual_route is not None or _virtual_route_from_metadata(metadata) is not None):
            self.physical_order = _physical_order_from_buses(bus_a, bus_b)
        self.extra = extra

        metadata_iov_payload = self._iov_payload_from_metadata(
            metadata,
            dual_input_legacy=dual_input_legacy,
        )
        self.metadata = metadata

        bus_slots_payload: dict[str, Any] = {}
        if bus_a or bus_b:
            real_config_path = self._dependency_path("realconfig", "real-config", target=target)
            real_config_metadata: dict[str, Any] = {
                "preset_path": str(target),
                "storage_scope": "preset",
            }
            board_reference = metadata.get("board_reference") if isinstance(metadata.get("board_reference"), dict) else None
            if isinstance(board_reference, dict):
                real_config_metadata["board_reference"] = deepcopy(board_reference)
            real_config = RealConfig.from_dict(
                {
                    "name": f"{self.name} Real Config",
                    "path": str(real_config_path),
                    "bus_a": bus_a,
                    "bus_b": bus_b,
                    "metadata": real_config_metadata,
                }
            )
            self.real_config_path = self._save_dependency(real_config, real_config_path)

            bus_a_slots, bus_a_bypass = self._ordered_loop_state(bus_a)
            bus_b_slots, bus_b_bypass = self._ordered_loop_state(bus_b)
            bus_b_filtered = [loop_id for loop_id in bus_b_slots if loop_id not in set(bus_a_slots)]
            loop_bypass = {**bus_a_bypass, **bus_b_bypass}
            bus_slots_payload = {
                "bus_a_slots": bus_a_slots,
                "bus_b_slots": bus_b_filtered,
                "loop_bypass": loop_bypass,
            }
        elif self.real_config_path:
            self.real_config_path = _normalise_optional_path(self, self.real_config_path)
            try:
                real_config = RealConfig.load(self.real_config_path)
                real_config_metadata = (
                    deepcopy(real_config.metadata)
                    if isinstance(real_config.metadata, dict)
                    else {}
                )
                real_config_metadata["preset_path"] = str(target)
                real_config_metadata["storage_scope"] = "preset"
                board_reference = metadata.get("board_reference")
                if isinstance(board_reference, dict):
                    real_config_metadata["board_reference"] = deepcopy(board_reference)
                real_config.metadata = real_config_metadata
                self.real_config_path = self._save_dependency(real_config, self.real_config_path)
            except (OSError, ValueError, json.JSONDecodeError):
                pass
        elif has_bus_payload:
            bus_slots_payload = {
                "bus_a_slots": [],
                "bus_b_slots": [],
            }

        # Every saved preset owns a complete firmware dependency, including
        # otherwise empty presets. This avoids partial-route recall fallbacks.
        firmware_path = self._dependency_path("firmware", "firmware", target=target)
        firmware = self._resolved_firmware(
            bus_slots_payload=bus_slots_payload,
            metadata_iov_payload=metadata_iov_payload,
        )
        self.firmware_path = self._save_dependency(firmware, firmware_path)
        self.iov_path = ""
        self.loops_path = ""
        self.route_iov = None
        self.route_slots = None
        self.route_misc = None
        self.virtual_route = None
        self.physical_order = None
        self.bus_state = ""

        if self.mixer:
            mixer_path = self._dependency_path("mixer", "mixer", target=target)
            mixer = Mixer.from_dict(
                {
                    "name": f"{self.name} Mixer",
                    "path": str(mixer_path),
                    **deepcopy(self.mixer),
                }
            )
            self.mixer_path = self._save_dependency(mixer, mixer_path)
            self.mixer = {}
        elif self.mixer_path:
            self.mixer_path = _normalise_optional_path(self, self.mixer_path)

        stack_sources = deepcopy(self.virtual_stacks) if isinstance(self.virtual_stacks, dict) else {}
        if self.virtual_stack and "primary" not in stack_sources:
            stack_sources["primary"] = deepcopy(self.virtual_stack)

        virtual_paths: list[str] = []
        for stack_id, stack_payload in stack_sources.items():
            pedals = _normalise_virtual_stack(stack_payload)
            if not pedals:
                continue
            stack_token = _slug(stack_id, fallback="primary")
            config_path = self._dependency_path("virtualconfig", f"virtual-{stack_token}", target=target)
            config = VirtualConfig.from_dict(
                {
                    "name": f"{self.name} Virtual {stack_token.title()}",
                    "path": str(config_path),
                    "stack_id": stack_id,
                    "pedals": pedals,
                    "runtime_enabled": False,
                }
            )
            virtual_paths.append(self._save_dependency(config, config_path))

        if virtual_paths:
            self.virtual_config_paths = _dedupe_preserve_order(virtual_paths)
            self.virtual_stack = []
            self.virtual_stacks = {}
        elif self.virtual_config_paths:
            self.virtual_config_paths = _normalise_path_list(self, self.virtual_config_paths)

        # Route state now belongs to firmware.json and MIDI-send rows belong
        # to the compact top-level `midi` object. Retain only UI state which
        # cannot be reconstructed from dependency documents.
        self._strip_route_ui_state(self.metadata)
        ui_state = _metadata_ui_state(self.metadata)
        ui_state.pop("midi_send_page", None)
        if not ui_state:
            self.metadata.pop("ui_state", None)
        self.metadata.pop("midi_send_page", None)
        self.metadata.pop("tag", None)
        self.metadata.pop("color", None)
        self.extra = {}
        self._sync_dependency_references()

    def _embedded_route_payload(self) -> dict[str, int]:
        """Build one route-state payload from embedded legacy/current fields."""
        payload = _extract_route_payload(
            {
                "route_iov": self.route_iov,
                "route_slots": self.route_slots,
                "route_misc": self.route_misc,
            }
        )
        if "route_slots" not in payload and self.bus_state:
            try:
                payload["route_slots"] = Loops.from_dict({"slot_string": self.bus_state}).route_slots
            except Exception:
                pass
        return payload

    def _build_route_request(self, route_state: dict[str, Any]) -> dict[str, Any]:
        """Build one complete ACP `AUDIO_ROUTE_SET` request packet."""
        defaults = self.route_command_defaults
        cmd = 0x10 | (0x40 if _coerce_bool(defaults.get("ack_required", True), default=True) else 0x00)
        return {
            "cmd": cmd,
            "dest_id": _coerce_byte(defaults.get("dest_id", 0x01)),
            "seq": _coerce_byte(defaults.get("seq", 0)),
            "data": {
                "route_iov": route_state["route_iov"],
                "route_slots": route_state["route_slots"],
                "route_misc": route_state["route_misc"],
                **({"virtual_route": route_state["virtual_route"]} if "virtual_route" in route_state else {}),
                **physical_order_fields(route_state.get("physical_order")),
            },
            "cobs": _coerce_bool(defaults.get("cobs", True), default=True),
        }

    @staticmethod
    def _is_route_source(entry: Any) -> bool:
        """Return whether one `firm_data` entry contains route content."""
        try:
            return bool(AudioRouteObject._collect_route_payloads(entry))
        except Exception:
            return False

    def _existing_route_packet(self, entries: list[Any]) -> dict[str, Any] | None:
        """Return the first explicit full route packet already present, if any."""
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            if not self._is_route_source(entry):
                continue
            if {"cmd", "dest_id", "seq"}.issubset(entry):
                return deepcopy(entry)
            route_payload = _extract_route_payload(entry)
            if len(route_payload) == 3:
                return self._build_route_request(route_payload)
        return None

    def _non_route_firm_entries(self, entries: list[Any]) -> list[Any]:
        """Return the non-route portion of a flattened `firm_data` list."""
        return [deepcopy(entry) for entry in entries if not self._is_route_source(entry)]

    @staticmethod
    def _has_command_opcode(entries: list[Any], opcode: int) -> bool:
        """Return whether one `firm_data` sequence already contains an ACP command opcode."""
        target = int(opcode) & 0x3F
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            try:
                cmd = int(entry.get("cmd", -1))
            except (TypeError, ValueError):
                continue
            if (cmd & 0x3F) == target:
                return True
        return False

    def _virtual_configs_from_merged(self, merged_dependencies: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
        """Collect virtual-stack payloads from merged dependencies and embedded state."""
        configs: dict[str, dict[str, Any]] = {}

        for dependency in merged_dependencies:
            dep_type = _clean_text(dependency.get("type")).lower()
            if dep_type != "virtualconfig" and "stack_id" not in dependency and "virtual_stack" not in dependency and "pedals" not in dependency:
                continue

            stack_id = _clean_text(dependency.get("stack_id", dependency.get("stackId", "primary"))).lower() or "primary"
            pedals = _normalise_virtual_stack(dependency.get("pedals", dependency.get("virtual_stack", [])))
            payload = deepcopy(dependency)
            payload["stack_id"] = stack_id
            payload["virtual_stack"] = pedals
            payload["pedals"] = deepcopy(pedals)
            configs[stack_id] = payload

        for stack_id, stack in self.virtual_stacks.items():
            configs.setdefault(
                stack_id,
                {
                    "type": "VirtualConfig",
                    "stack_id": stack_id,
                    "virtual_stack": deepcopy(stack),
                    "pedals": deepcopy(stack),
                },
            )

        return configs

    def _mixer_from_merged(self, merged_dependencies: list[dict[str, Any]]) -> dict[str, Any] | None:
        """Resolve the most relevant mixer payload from dependencies or embedded state."""
        for dependency in merged_dependencies:
            dep_type = _clean_text(dependency.get("type")).lower()
            if dep_type == "mixer" or "mixerChannels" in dependency or "channels" in dependency or {"global_mute", "use_ch1", "use_ch2"}.issubset(dependency):
                return Mixer.from_dict(dependency).to_dict()

        if self.mixer:
            return Mixer.from_dict(self.mixer).to_dict()
        return None

    def _real_config_from_merged(
        self,
        merged_dependencies: list[dict[str, Any]],
        *,
        max_depth: int = 20,
    ) -> dict[str, Any] | None:
        """Resolve the most relevant real-pedal inventory payload."""
        for dependency in merged_dependencies:
            dep_type = _clean_text(dependency.get("type")).lower()
            if dep_type == "realconfig" or "slot_map" in dependency or "bus_a" in dependency or "bus_b" in dependency:
                return RealConfig.from_dict(dependency).merge(include_missing=True, max_depth=max_depth)
        return None

    def build_apply_firm_data(self, *, max_depth: int = 20) -> list[Any]:
        """Build the final apply-ready firmware packet definition sequence."""
        merged = self.merge(max_depth=max_depth)
        return list(merged.get("firm_data") or [])

    def packets(self, *, max_depth: int = 20) -> list[bytes]:
        """Encode this preset's apply-ready firmware packets into bytes."""
        entries = self.build_apply_firm_data(max_depth=max_depth)
        self.firmware._validate_raw_export(entries)
        return [self._packet_to_bytes(packet) for packet in entries]

    def firm(
        self,
        port: str | None = None,
        *,
        max_depth: int = 20,
        baudrate: int = HoustonObject.DEFAULT_BAUDRATE,
        timeout: float = 0.25,
        inter_packet_delay: float = 0.0,
        line_ending: bytes = b"",
        writer: Any | None = None,
    ) -> list[bytes]:
        """Send the apply-ready firmware packet sequence for this preset."""
        apply_firm_data = self.build_apply_firm_data(max_depth=max_depth)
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

    def save(self, path: str | Path | None = None) -> Path:
        """Save after materialising dependency HoustonObjects."""
        target = self._canonical_preset_path(self._ensure_target_path(path))
        self.prepare_for_storage(target)
        saved_path = super().save(target)
        mapped_address = _mapped_preset_midi_address(self)
        if mapped_address and mapped_address != self.midi.get("midi_address"):
            self.midi["midi_address"] = mapped_address
            saved_path = super().save(target)
        return saved_path

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "Preset":
        """Build one Preset from HoustonObject or legacy preset payload data."""
        payload = source if isinstance(source, dict) else {}

        source_metadata = deepcopy(payload.get("metadata")) if isinstance(payload.get("metadata"), dict) else {}
        if _clean_text(payload.get("id")) and "id" not in source_metadata:
            source_metadata["id"] = _clean_text(payload.get("id"))
        relative_path = payload.get("relative_path", payload.get("relativePath"))
        if _clean_text(relative_path) and "relative_path" not in source_metadata:
            source_metadata["relative_path"] = _clean_text(relative_path)

        tag = str(payload.get("tag") or source_metadata.get("tag") or "").strip()
        tags = _normalise_tags(payload.get("tags"))
        if not tags:
            tags = _normalise_tags(tag or payload.get("description"))
        tag = tags[0] if tags else tag

        path_owner = HoustonObject(path=payload.get("path", ""))
        dependencies = _dependency_paths_from_data(path_owner, payload.get("data", []))

        virtual_stack = payload.get("virtual_stack", [])
        virtual_stacks = payload.get("virtual_stacks", {})
        if "virtual_stack_fixed" in payload and isinstance(payload["virtual_stack_fixed"], list):
            virtual_stacks = dict(virtual_stacks) if isinstance(virtual_stacks, dict) else {}
            virtual_stacks.setdefault("fixed", payload["virtual_stack_fixed"])

        mixer_payload = payload.get("mixer", payload.get("mixerSettings", payload.get("mixerChannels", {})))
        if isinstance(mixer_payload, list):
            mixer_payload = {"channels": mixer_payload}

        route_payload = _extract_route_payload(payload)
        raw_extra = payload.get("extra") if isinstance(payload.get("extra"), dict) else {}
        for candidate in (raw_extra.get("route_state"), raw_extra.get("route_packet")):
            for key, value in _extract_route_payload(candidate).items():
                route_payload.setdefault(key, value)
        if len(route_payload) < len(AUDIO_ROUTE_FIELDS) and payload.get("firm_data"):
            try:
                decoded_route = AudioRouteObject.state_from_sources(
                    payload.get("firm_data"),
                    require_complete=False,
                )
            except Exception:
                decoded_route = {}
            for key, value in decoded_route.items():
                route_payload.setdefault(key, value)

        midi = _normalise_preset_midi(payload.get("midi", {}), metadata=source_metadata, payload=payload)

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
            "description",
            "tag",
            "tags",
            "tempo",
            "volume",
            "color",
            "schema_version",
            "snapshot_info",
            "metadata",
            "midi",
            "route_command_defaults",
            "firmware_path",
            "iov_path",
            "loops_path",
            "misc_path",
            "mixer_path",
            "real_config_path",
            "virtual_config_paths",
            "footswitch_paths",
            "virtual_stack",
            "virtual_stacks",
            "virtual_stack_fixed",
            "mixer",
            "mixerSettings",
            "mixerChannels",
            "bus_state",
            "route_iov",
            "route_slots",
            "route_misc",
            "virtual_route",
            "physical_order",
            "physicalOrder",
            "virtualRoute",
            "extra",
            "id",
            "relative_path",
            "relativePath",
            "midi_address",
            "midi_out",
            "midiOut",
            "midi_send_page",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        return cls(
            name=str(payload.get("name") or "New Preset"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "Preset"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            description=str(payload.get("description") or tag or ""),
            tag=tag,
            tags=tags,
            tempo=payload.get("tempo", 120.0),
            volume=payload.get("volume", 75.0),
            color=str(payload.get("color") or source_metadata.get("color") or DEFAULT_COLOR),
            schema_version=str(payload.get("schema_version") or CURRENT_SCHEMA_VERSION),
            snapshot_info=payload.get("snapshot_info", {}),
            metadata=source_metadata,
            midi=midi,
            route_command_defaults=payload.get("route_command_defaults", {}),
            firmware_path=payload.get("firmware_path") or dependencies["firmware_path"],
            iov_path=payload.get("iov_path") or dependencies["iov_path"],
            loops_path=payload.get("loops_path") or dependencies["loops_path"],
            mixer_path=payload.get("mixer_path") or dependencies["mixer_path"],
            real_config_path=payload.get("real_config_path") or dependencies["real_config_path"],
            virtual_config_paths=payload.get("virtual_config_paths") or dependencies["virtual_config_paths"],
            footswitch_paths=payload.get("footswitch_paths", []),
            virtual_stack=virtual_stack,
            virtual_stacks=virtual_stacks,
            mixer=mixer_payload,
            bus_state=payload.get("bus_state", ""),
            route_iov=route_payload.get("route_iov"),
            route_slots=route_payload.get("route_slots"),
            route_misc=route_payload.get("route_misc"),
            virtual_route=_virtual_route_from_payload(payload) or _virtual_route_from_payload(raw_extra),
            physical_order=_physical_order_from_payload(payload) or _physical_order_from_payload(raw_extra),
            extra=extra,
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise the readable, dependency-backed schema-2 preset index."""
        relative_path = _clean_text(self.metadata.get("relative_path"))
        if not relative_path and self.path:
            target = self._canonical_json_path(self.path)
            presets_root = self._presets_root(target)
            relative_path = (
                target.relative_to(presets_root).as_posix()
                if presets_root is not None
                else target.name
            )
        preset_id = _clean_text(self.metadata.get("id"))
        if not preset_id:
            preset_id = Path(self.path).parent.name if self.path else _slug(self.name)

        payload: dict[str, Any] = {
            "name": self.name,
            "id": preset_id,
            "creation_time": self.creation_time,
            "last_save_time": self.last_save_time,
            "type": "Preset",
            "path": str(self.path or ""),
            "relative_path": relative_path,
            "color": self.color,
            "schema_version": CURRENT_SCHEMA_VERSION,
            "tags": list(self.tags),
            "data": _relative_dependency_paths(self),
            "midi": _normalise_preset_midi(self.midi),
        }

        metadata = deepcopy(self.metadata)
        metadata.pop("color", None)
        metadata.pop("tag", None)
        metadata.pop("id", None)
        metadata.pop("relative_path", None)
        ui_state = _metadata_ui_state(metadata)
        ui_state.pop("midi_send_page", None)
        if not ui_state:
            metadata.pop("ui_state", None)
        if metadata:
            payload["metadata"] = metadata
        return payload

    def to_summary_dict(self) -> dict[str, Any]:
        """Return song-slot metadata without reading routing dependencies."""
        return {
            "name": self.name,
            "path": str(self.path or ""),
            "description": ", ".join(self.tags),
            "color": self.color,
        }

    def to_library_dict(self, *, include_route: bool = True) -> dict[str, Any]:
        """Hydrate schema 2 for preset managers and save responses."""
        payload = self.to_dict()
        tag = ", ".join(self.tags)
        metadata = deepcopy(payload.get("metadata", {}))
        if tag:
            metadata["tag"] = tag
        ui_state = _metadata_ui_state(metadata)
        ui_state["midi_send_page"] = _midi_send_page_from_compact(self.midi.get("midi_out", []))
        metadata["ui_state"] = ui_state
        payload.update(
            {
                "description": tag,
                "tag": tag,
                "tempo": 120.0,
                "volume": 75.0,
                "snapshot_info": {},
                "metadata": metadata,
                "firmware_path": self.firmware_path,
                "mixer_path": self.mixer_path,
                "real_config_path": self.real_config_path,
                "virtual_config_paths": list(self.virtual_config_paths),
            }
        )
        if include_route:
            firmware = self._resolved_firmware()
            payload.update(physical_order_fields(firmware.physical_order))
            if firmware.virtual_route is not None:
                payload["virtual_route"] = {"v1": firmware.virtual_route[0], "v2": firmware.virtual_route[1]}
        return payload

    def manager_summary(self) -> dict[str, Any]:
        """Read compact dependencies needed to describe a preset in the manager."""
        def read_dependency(reference: str) -> dict[str, Any]:
            base = self._canonical_json_path(self.path).parent if self.path else None
            path = self._canonical_json_path(reference, base=base)
            with open(path, encoding="utf-8") as stream:
                payload = json.load(stream)
            if not isinstance(payload, dict):
                raise ValueError("Invalid preset dependency")
            return payload

        summary: dict[str, Any] = {"realPedals": None, "virtualEffects": None, "virtualLoops": None}
        try:
            real = read_dependency(self.real_config_path) if self.real_config_path else self.extra
            assignments = real.get("assignments")
            entries = assignments if isinstance(assignments, list) else [
                entry for bus in ("bus_a", "bus_b")
                for entry in (real.get(bus) if isinstance(real.get(bus), list) else [])
            ]
            summary["realPedals"] = sum(
                1 for entry in entries if isinstance(entry, dict)
                and not (isinstance(entry.get("metadata"), dict) and entry["metadata"].get("virtualOnlyRouteAnchor") is True)
            )
        except (OSError, ValueError, TypeError):
            pass

        try:
            stacks = list(self.virtual_stacks.values())
            if self.virtual_config_paths:
                stacks = []
                for path in self.virtual_config_paths:
                    config = read_dependency(path)
                    pedals = config.get("pedals", config.get("virtual_stack"))
                    if not isinstance(pedals, list):
                        raise ValueError("Invalid virtual stack")
                    stacks.append(pedals)
            summary["virtualEffects"] = sum(
                1 for stack in stacks for effect in stack
                if isinstance(effect, dict)
                and effect.get("enabled", (effect.get("metadata") or {}).get("enabled", True)) is not False
            )
        except (OSError, ValueError, TypeError, AttributeError):
            pass

        try:
            firmware = self._resolved_firmware()
            state = IOV.decode_route_iov(firmware.route_iov)
            route = firmware.virtual_route
            summary["virtualLoops"] = [
                {"id": index, "enabled": not state[f"v{index}_bypass"],
                 "position": VIRTUAL_POSITION_NAMES[route[index - 1]] if route else None}
                for index in (1, 2)
            ]
        except (OSError, ValueError, TypeError, KeyError, IndexError):
            pass
        return summary

    def merge(self, include_missing: bool = True, max_depth: int = 20) -> dict[str, Any]:
        """Flatten this preset and resolve apply-ready route/mixer/stack state."""
        self._sync_dependency_references()
        merged = super().merge(include_missing=include_missing, max_depth=max_depth)

        # Embedded schema-1 packets remain usable before their next save;
        # schema 2 itself persists these through dependency documents only.
        flattened_firm_data = list(self.firm_data or [])
        flattened_firm_data.extend(list(merged.get("firm_data") or []))
        merged_dependencies = list(merged.get("merged_data") or [])
        route_sources: list[Any] = [flattened_firm_data]
        embedded_route = self._embedded_route_payload()
        if embedded_route:
            route_sources.append(embedded_route)

        try:
            route_state = AudioRouteObject.state_from_sources(
                *route_sources,
                require_complete=False,
            )
        except Exception:
            route_state = {}
        firmware = self._resolved_firmware()
        if not all(field in route_state for field in AUDIO_ROUTE_FIELDS):
            route_state = {field: getattr(firmware, field) for field in AUDIO_ROUTE_FIELDS}
        if firmware.virtual_route is not None:
            route_state = normalise_full_route(
                firmware.route_iov, firmware.route_slots, firmware.route_misc,
                virtual_route=firmware.virtual_route,
                physical_order=firmware.physical_order,
            ).as_dict()
            route_state = {key: value for key, value in route_state.items() if key in (*AUDIO_ROUTE_FIELDS, "virtual_route", "physical_order")}
        merged["route_state"] = route_state

        existing_route_packet = self._existing_route_packet(flattened_firm_data)
        route_packet = existing_route_packet if firmware.virtual_route is None else None
        if route_packet is None and all(field_name in route_state for field_name in AUDIO_ROUTE_FIELDS):
            route_packet = self._build_route_request(route_state)
        if route_packet is not None:
            merged["route_packet"] = route_packet

        if "route_slots" in route_state and route_state["route_slots"] != 0:
            try:
                merged["bus_state"] = Loops.decode_route_slots(route_state["route_slots"])["slot_string"]
            except Exception:
                if self.bus_state:
                    merged["bus_state"] = self.bus_state
        elif self.bus_state:
            merged["bus_state"] = self.bus_state

        virtual_configs = self._virtual_configs_from_merged(merged_dependencies)
        if virtual_configs:
            merged["virtual_configs"] = deepcopy(virtual_configs)
            primary_stack = (
                virtual_configs.get("primary", {}).get("virtual_stack")
                or next(iter(virtual_configs.values())).get("virtual_stack", [])
            )
        else:
            primary_stack = deepcopy(self.virtual_stacks.get("primary", self.virtual_stack))

        merged["virtual_stack"] = deepcopy(primary_stack)
        merged["pedals"] = deepcopy(primary_stack)
        merged["pedal_count"] = len(primary_stack)

        mixer_payload = self._mixer_from_merged(merged_dependencies)
        derived_mixer_packet: dict[str, Any] | None = None
        if mixer_payload is not None:
            mixer_object = Mixer.from_dict(mixer_payload)
            mixer_object.sync_hardware_from_channels()
            merged["mixer"] = mixer_object.to_dict()
            merged["mixerSettings"] = deepcopy(mixer_object.channels)
            merged["mixerChannels"] = deepcopy(mixer_object.channels)
            if not self._has_command_opcode(flattened_firm_data, Mixer.MIXER_SET_OPCODE):
                derived_mixer_packet = mixer_object.build_set_request()

        real_config_payload = self._real_config_from_merged(merged_dependencies, max_depth=max_depth)
        if real_config_payload is not None:
            merged["real_config"] = real_config_payload
            merged["bus_a"] = deepcopy(real_config_payload.get("bus_a", []))
            merged["bus_b"] = deepcopy(real_config_payload.get("bus_b", []))

        hydrated_tag = ", ".join(self.tags)
        merged["description"] = hydrated_tag
        merged["tag"] = hydrated_tag
        merged["tags"] = list(self.tags)
        merged["tempo"] = 120.0
        merged["volume"] = 75.0
        merged["color"] = self.color
        merged["schema_version"] = CURRENT_SCHEMA_VERSION
        merged["snapshot_info"] = {}
        merged_metadata = deepcopy(self.metadata)
        if "route_iov" in route_state:
            merged_ui_state = _metadata_ui_state(merged_metadata)
            merged_ui_state.update(self._ui_state_from_route_iov(route_state["route_iov"]))
            if firmware.virtual_route is not None:
                merged_ui_state["virtual_loop_positions"] = {
                    "1": VIRTUAL_POSITION_NAMES[firmware.virtual_route[0]],
                    "2": VIRTUAL_POSITION_NAMES[firmware.virtual_route[1]],
                }
            merged_metadata["ui_state"] = merged_ui_state
        if hydrated_tag:
            merged_metadata["tag"] = hydrated_tag
        merged_ui_state = _metadata_ui_state(merged_metadata)
        merged_ui_state["midi_send_page"] = _midi_send_page_from_compact(self.midi.get("midi_out", []))
        merged_metadata["ui_state"] = merged_ui_state
        merged["metadata"] = merged_metadata
        merged["midi"] = deepcopy(self.midi)
        merged["route_command_defaults"] = dict(self.route_command_defaults)
        merged["firm_data_fragments"] = deepcopy(flattened_firm_data)

        final_firm_data: list[Any] = []
        if route_packet is not None:
            final_firm_data.append(route_packet)
        final_firm_data.extend(self._non_route_firm_entries(flattened_firm_data))
        if derived_mixer_packet is not None:
            final_firm_data.append(derived_mixer_packet)
        merged["firm_data"] = final_firm_data or None

        return merged

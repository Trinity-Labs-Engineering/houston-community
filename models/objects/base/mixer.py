"""HoustonObject type for mixer UI state and ACP V1 LM1972 control."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any, ClassVar

from ._acp_common import (
    ACPCommandObject,
    _clean_text,
    _clamp_float,
    _coerce_bool,
    _coerce_u16,
)


DEFAULT_CHANNELS = [
    {"id": 1, "name": "Guitar In", "level": 75.0, "pan": 0.0, "mute": False, "solo": False, "phase": False, "type": "input"},
    {"id": 2, "name": "Loop 1", "level": 80.0, "pan": -15.0, "mute": False, "solo": False, "phase": False, "type": "loop"},
    {"id": 3, "name": "Loop 2", "level": 70.0, "pan": 10.0, "mute": False, "solo": False, "phase": False, "type": "loop"},
    {"id": 4, "name": "Loop 3", "level": 65.0, "pan": -5.0, "mute": False, "solo": False, "phase": False, "type": "loop"},
    {"id": 5, "name": "Loop 4", "level": 60.0, "pan": 20.0, "mute": False, "solo": False, "phase": False, "type": "loop"},
    {"id": 6, "name": "Loop 5", "level": 75.0, "pan": 0.0, "mute": False, "solo": False, "phase": False, "type": "loop"},
    {"id": 7, "name": "Master", "level": 80.0, "pan": 0.0, "mute": False, "solo": False, "phase": False, "type": "master"},
]
VALID_CHANNEL_TYPES = {"input", "loop", "master", "aux", "bus"}
DEFAULT_MAX_ATTENUATION_CB = 6000
CURRENT_SCHEMA_VERSION = "2.0"
MIXER_MUTE_FLAG_OFFSET = 0
MIXER_SOLO_FLAG_OFFSET = 6
MIXER_GLOBAL_MUTE_FLAG = 1 << 12
MIXER_BUS_B_PHASE_FLAG = 1 << 13
MIXER_DISPLAY_DB_MIN = -60.0
MIXER_DISPLAY_DB_MAX = 6.0
# Keep the lowest UI fader position at roughly 75% of the CS4282P ALSA
# control's raw range; the codec's full -127.5 dB range is effectively mute.
VIRTUAL_LOOP_INPUT_DB_MIN = -32.0
VIRTUAL_LOOP_INPUT_DB_MAX = 0.0
VIRTUAL_LOOP_OUTPUT_DB_MIN = -10.0
VIRTUAL_LOOP_OUTPUT_DB_MAX = 0.0
VIRTUAL_LOOP_INPUT_BASELINE_DB = 0.0
VIRTUAL_LOOP_OUTPUT_BASELINE_DB = 0.0
VIRTUAL_LOOP_AMIXER_BASELINE_PERCENT = 88.0

RUNTIME_MIXER_STRIPS = [
    {
        "strip_id": "virtual-loop-in-1",
        "name": "VL-1 Input",
        "type": "loop",
        "control": "alsa_codec",
        "kind": "vl_input",
        "virtual_loop": 1,
        # Rev-E V1 is codec channel 0, exposed as ALSA input 1.
        "alsa_control": "IN1 Volume",
        "min_db": VIRTUAL_LOOP_INPUT_DB_MIN,
        "max_db": VIRTUAL_LOOP_INPUT_DB_MAX,
        "baseline_db": VIRTUAL_LOOP_INPUT_BASELINE_DB,
    },
    {
        "strip_id": "virtual-loop-in-2",
        "name": "VL-2 Input",
        "type": "loop",
        "control": "alsa_codec",
        "kind": "vl_input",
        "virtual_loop": 2,
        # Rev-E V2 is codec channel 1, exposed as ALSA input 2.
        "alsa_control": "IN2 Volume",
        "min_db": VIRTUAL_LOOP_INPUT_DB_MIN,
        "max_db": VIRTUAL_LOOP_INPUT_DB_MAX,
        "baseline_db": VIRTUAL_LOOP_INPUT_BASELINE_DB,
    },
    {
        "strip_id": "bus-a-gain",
        "name": "Bus A",
        "type": "bus",
        "control": "firmware_text",
        "bus": "BUSA",
        "min_db": -60.0,
        "max_db": 0.0,
        "baseline_db": 0.0,
    },
    {
        "strip_id": "bus-b-gain",
        "name": "Bus B",
        "type": "bus",
        "control": "firmware_text",
        "bus": "BUSB",
        "min_db": -60.0,
        "max_db": 0.0,
        "baseline_db": 0.0,
    },
    {
        "strip_id": "virtual-loop-out-1",
        "name": "VL-1 Master",
        "type": "loop",
        "control": "guitarix",
        "kind": "vl_output",
        "virtual_loop": 1,
        "stack_id": "primary",
        "params": ["amp.out_master"],
        "min_db": VIRTUAL_LOOP_OUTPUT_DB_MIN,
        "max_db": VIRTUAL_LOOP_OUTPUT_DB_MAX,
        "baseline_db": VIRTUAL_LOOP_OUTPUT_BASELINE_DB,
    },
    {
        "strip_id": "virtual-loop-out-2",
        "name": "VL-2 Master",
        "type": "loop",
        "control": "guitarix",
        "kind": "vl_output",
        "virtual_loop": 2,
        "stack_id": "secondary",
        "params": ["amp.out_master"],
        "min_db": VIRTUAL_LOOP_OUTPUT_DB_MIN,
        "max_db": VIRTUAL_LOOP_OUTPUT_DB_MAX,
        "baseline_db": VIRTUAL_LOOP_OUTPUT_BASELINE_DB,
    },
]


def _level_to_display_db(level: Any) -> float:
    """Convert a 0..100 fader level into the mixer dB scale shown by the UI."""
    clamped = _clamp_float(level, 0.0, 100.0, fallback=100.0)
    db_value = MIXER_DISPLAY_DB_MIN + (clamped / 100.0) * (MIXER_DISPLAY_DB_MAX - MIXER_DISPLAY_DB_MIN)
    bounded = max(MIXER_DISPLAY_DB_MIN, min(MIXER_DISPLAY_DB_MAX, db_value))
    return round(bounded * 2.0) / 2.0


def _display_db_to_level(db_value: Any) -> float:
    """Convert one displayed dB value back into a 0..100 fader level."""
    db_level = _clamp_float(db_value, MIXER_DISPLAY_DB_MIN, MIXER_DISPLAY_DB_MAX, fallback=0.0)
    span = MIXER_DISPLAY_DB_MAX - MIXER_DISPLAY_DB_MIN
    if span <= 0:
        return 100.0
    return round(((db_level - MIXER_DISPLAY_DB_MIN) / span) * 100.0, 2)


def _strip_level_to_display_db(strip: dict[str, Any], level: Any) -> float:
    """Convert a 0..100 fader level into that runtime strip's dB range."""
    if "min_db" not in strip or "max_db" not in strip:
        return _level_to_display_db(level)

    clamped = _clamp_float(level, 0.0, 100.0, fallback=100.0)
    min_db = _clamp_float(strip.get("min_db"), -160.0, 120.0, fallback=VIRTUAL_LOOP_INPUT_DB_MIN)
    max_db = _clamp_float(strip.get("max_db"), -160.0, 120.0, fallback=VIRTUAL_LOOP_INPUT_DB_MAX)
    if max_db <= min_db:
        return round(min_db * 100.0) / 100.0
    db_value = min_db + (clamped / 100.0) * (max_db - min_db)
    return round(db_value * 100.0) / 100.0


def _strip_display_db_to_level(strip: dict[str, Any], db_value: Any) -> float:
    """Convert a runtime strip dB value back into a 0..100 fader level."""
    if "min_db" not in strip or "max_db" not in strip:
        return _display_db_to_level(db_value)

    min_db = _clamp_float(strip.get("min_db"), -160.0, 120.0, fallback=VIRTUAL_LOOP_INPUT_DB_MIN)
    max_db = _clamp_float(strip.get("max_db"), -160.0, 120.0, fallback=VIRTUAL_LOOP_INPUT_DB_MAX)
    db_level = _clamp_float(db_value, min_db, max_db, fallback=0.0)
    span = max_db - min_db
    if span <= 0:
        return 100.0
    return round(((db_level - min_db) / span) * 100.0, 2)


MIXER_ZERO_BASELINE_LEVELS = [
    {
        "strip_id": "virtual-loop-in-1",
        "level": _strip_display_db_to_level(RUNTIME_MIXER_STRIPS[0], VIRTUAL_LOOP_INPUT_BASELINE_DB),
        "db": VIRTUAL_LOOP_INPUT_BASELINE_DB,
    },
    {
        "strip_id": "virtual-loop-in-2",
        "level": _strip_display_db_to_level(RUNTIME_MIXER_STRIPS[1], VIRTUAL_LOOP_INPUT_BASELINE_DB),
        "db": VIRTUAL_LOOP_INPUT_BASELINE_DB,
    },
    {"strip_id": "bus-a-gain", "level": _strip_display_db_to_level(RUNTIME_MIXER_STRIPS[2], 0.0), "db": 0.0},
    {"strip_id": "bus-b-gain", "level": _strip_display_db_to_level(RUNTIME_MIXER_STRIPS[3], 0.0), "db": 0.0},
    {
        "strip_id": "virtual-loop-out-1",
        "level": _strip_display_db_to_level(RUNTIME_MIXER_STRIPS[4], VIRTUAL_LOOP_OUTPUT_BASELINE_DB),
        "db": VIRTUAL_LOOP_OUTPUT_BASELINE_DB,
    },
    {
        "strip_id": "virtual-loop-out-2",
        "level": _strip_display_db_to_level(RUNTIME_MIXER_STRIPS[5], VIRTUAL_LOOP_OUTPUT_BASELINE_DB),
        "db": VIRTUAL_LOOP_OUTPUT_BASELINE_DB,
    },
]


def _default_channels() -> list[dict[str, Any]]:
    """Return a deep-copied default mixer channel list."""
    return _runtime_default_channels()


def _runtime_mixer_strip(strip_id: Any) -> dict[str, Any] | None:
    """Return one runtime mixer strip definition by stable UI identifier."""
    needle = _clean_text(strip_id).lower()
    for strip in RUNTIME_MIXER_STRIPS:
        if strip["strip_id"] == needle:
            return deepcopy(strip)
    return None


def _runtime_mixer_channels_from_levels(levels: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Build the six runtime mixer channel records from a strip-level list."""
    by_strip_id = {
        _clean_text(item.get("strip_id")).lower(): item
        for item in levels
        if isinstance(item, dict)
    }
    channels: list[dict[str, Any]] = []
    for index, strip in enumerate(RUNTIME_MIXER_STRIPS):
        baseline = by_strip_id.get(strip["strip_id"], {})
        if "db" in baseline:
            level = _strip_display_db_to_level(strip, baseline.get("db"))
        else:
            level = _clamp_float(baseline.get("level", 75.0), 0.0, 100.0, fallback=75.0)
        channel = {
            "id": index + 1,
            "strip_id": strip["strip_id"],
            "name": strip["name"],
            "level": level,
            "db": _strip_level_to_display_db(strip, level),
            "pan": 0.0,
            "mute": False,
            "solo": False,
            "phase": False,
            "type": strip["type"],
        }
        if "bus" in strip:
            channel["bus"] = strip["bus"]
        channels.append(channel)
    return channels


def _runtime_default_channels() -> list[dict[str, Any]]:
    """Return the six-strip mixer channel list used by the runtime mixer UI."""
    return _runtime_mixer_channels_from_levels(MIXER_ZERO_BASELINE_LEVELS)


def _zero_baseline_channels() -> list[dict[str, Any]]:
    """Return channels for the hard-coded zero/baseline mixer state."""
    return _runtime_mixer_channels_from_levels(MIXER_ZERO_BASELINE_LEVELS)


def _normalise_channel_type(value: Any) -> str:
    """Normalise one mixer channel type token."""
    token = _clean_text(value).lower()
    return token if token in VALID_CHANNEL_TYPES else "loop"


def _channel_fallback(index: int) -> dict[str, Any]:
    """Return one default channel payload for the provided index."""
    runtime_defaults = _runtime_default_channels()
    if index < len(runtime_defaults):
        return deepcopy(runtime_defaults[index])
    channel_id = index + 1
    return {
        "id": channel_id,
        "name": f"Channel {channel_id}",
        "level": 75.0,
        "pan": 0.0,
        "mute": False,
        "solo": False,
        "phase": False,
        "type": "loop",
    }


def _normalise_channel(source: Any, index: int) -> dict[str, Any]:
    """Normalise one mixer channel record."""
    fallback = _channel_fallback(index)
    if not isinstance(source, dict):
        source = {}

    channel_id_raw = source.get("id", source.get("channel_id", fallback["id"]))
    try:
        channel_id = int(channel_id_raw)
    except (TypeError, ValueError):
        channel_id = int(fallback["id"])
    if channel_id < 1:
        channel_id = int(fallback["id"])

    name = _clean_text(source.get("name", fallback["name"])) or fallback["name"]
    level = _clamp_float(source.get("level", fallback["level"]), 0.0, 100.0, fallback=float(fallback["level"]))
    pan = _clamp_float(source.get("pan", fallback["pan"]), -100.0, 100.0, fallback=float(fallback["pan"]))
    mute = _coerce_bool(source.get("mute", fallback["mute"]))
    solo = _coerce_bool(source.get("solo", fallback["solo"]))
    phase = _coerce_bool(source.get("phase", fallback["phase"]))
    channel_type = _normalise_channel_type(source.get("type", fallback["type"]))

    channel = {
        "id": channel_id,
        "name": name,
        "level": level,
        "pan": pan,
        "mute": mute,
        "solo": solo,
        "phase": phase,
        "type": channel_type,
    }
    for key, value in source.items():
        if key not in channel:
            channel[key] = deepcopy(value)
    return channel


def _normalise_channels(source: Any) -> list[dict[str, Any]]:
    """Normalise one collection of mixer channel records."""
    if not isinstance(source, list):
        return _default_channels()

    channels = [_normalise_channel(item, index) for index, item in enumerate(source)]
    if not channels:
        return _default_channels()
    return channels


def _channels_from_legacy_arrays(
    faders: Any,
    pans: Any,
    mutes: Any,
    solos: Any,
    phase: Any,
) -> list[dict[str, Any]]:
    """Build channel records from the Houston 0.8 array-shaped mixer state."""
    sources = [
        list(faders) if isinstance(faders, list) else [],
        list(pans) if isinstance(pans, list) else [],
        list(mutes) if isinstance(mutes, list) else [],
        list(solos) if isinstance(solos, list) else [],
        list(phase) if isinstance(phase, list) else [],
    ]
    count = max([len(values) for values in sources] + [len(_runtime_default_channels())])
    channels: list[dict[str, Any]] = []
    for index in range(count):
        fallback = _channel_fallback(index)
        channels.append(
            {
                "id": fallback["id"],
                "name": fallback["name"],
                "level": _clamp_float(
                    sources[0][index] if index < len(sources[0]) else fallback["level"],
                    0.0,
                    100.0,
                    fallback=float(fallback["level"]),
                ),
                "pan": _clamp_float(
                    sources[1][index] if index < len(sources[1]) else fallback["pan"],
                    -100.0,
                    100.0,
                    fallback=float(fallback["pan"]),
                ),
                "mute": _coerce_bool(sources[2][index] if index < len(sources[2]) else fallback["mute"]),
                "solo": _coerce_bool(sources[3][index] if index < len(sources[3]) else fallback["solo"]),
                "phase": _coerce_bool(sources[4][index] if index < len(sources[4]) else fallback["phase"]),
                "type": fallback["type"],
            }
        )
    return channels


def _legacy_lists_from_channels(channels: list[dict[str, Any]]) -> dict[str, list[Any]]:
    """Project the channel list into the Houston 0.8 array-shaped fields."""
    return {
        "faders": [float(channel.get("level", 0.0)) for channel in channels],
        "pans": [float(channel.get("pan", 0.0)) for channel in channels],
        "mutes": [bool(channel.get("mute", False)) for channel in channels],
        "solos": [bool(channel.get("solo", False)) for channel in channels],
        "phase": [bool(channel.get("phase", False)) for channel in channels],
    }


def _normalise_hardware_bindings(source: Any) -> dict[str, dict[str, Any]]:
    """Normalise the logical-channel to LM1972-channel binding map."""
    defaults = {
        "ch1": {"channel_id": 3, "channel_name": "Bus A"},
        "ch2": {"channel_id": 4, "channel_name": "Bus B"},
    }
    if not isinstance(source, dict):
        return defaults

    bindings = deepcopy(defaults)
    for key in ("ch1", "ch2"):
        raw_value = source.get(key)
        if not isinstance(raw_value, dict):
            continue
        binding = deepcopy(bindings[key])
        if "channel_id" in raw_value:
            try:
                channel_id = int(raw_value["channel_id"])
            except (TypeError, ValueError):
                channel_id = binding["channel_id"]
            if channel_id > 0:
                binding["channel_id"] = channel_id
        if "channel_name" in raw_value:
            channel_name = _clean_text(raw_value["channel_name"])
            if channel_name:
                binding["channel_name"] = channel_name
        bindings[key] = binding
    return bindings


def _compact_level(value: Any) -> int | float:
    """Return one bounded level using the shortest lossless JSON number."""
    level = round(_clamp_float(value, 0.0, 100.0, fallback=100.0), 2)
    return int(level) if level.is_integer() else level


def _storage_display_db_to_level(strip: dict[str, Any], db_value: Any) -> float:
    """Use the MixerPage scale when hydrating one persisted strip value."""
    return _strip_display_db_to_level(strip, db_value)


def _storage_level_to_display_db(strip: dict[str, Any], level: Any) -> float:
    """Use the MixerPage scale when projecting one persisted strip value."""
    return _strip_level_to_display_db(strip, level)


def _migrate_legacy_runtime_levels(channels: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Resolve legacy rich records whose level and dB fields used different scales."""
    migrated = deepcopy(channels)
    for index, strip in enumerate(RUNTIME_MIXER_STRIPS):
        channel = _channel_for_runtime_strip(migrated, strip, index)
        # Older MixerPage records used obsolete level scales for VL inputs and
        # firmware buses, while their dB fields described the sound users had
        # actually configured.  Perform that migration once, before schema 2
        # makes the six level values authoritative.
        if (strip.get("kind") == "vl_input" or strip.get("control") == "firmware_text") and "db" in channel:
            level = _storage_display_db_to_level(strip, channel.get("db"))
            channel["level"] = level
            channel["db"] = _storage_level_to_display_db(strip, level)
    return migrated


def _channel_for_runtime_strip(
    channels: list[dict[str, Any]],
    strip: dict[str, Any],
    index: int,
) -> dict[str, Any]:
    """Resolve one runtime strip from a possibly legacy ordered channel list."""
    strip_id = strip["strip_id"]
    for channel in channels:
        if isinstance(channel, dict) and _clean_text(channel.get("strip_id")).lower() == strip_id:
            return channel
    if index < len(channels) and isinstance(channels[index], dict):
        return channels[index]
    return _runtime_default_channels()[index]


def _compact_data_from_channels(
    channels: list[dict[str, Any]],
    *,
    global_mute: bool,
    bus_b_phase_invert: bool,
) -> list[Any]:
    """Encode the six runtime strips as one level vector and one state bitfield.

    Bits 0..5 are per-strip mute, bits 6..11 are per-strip solo, bit 12 is
    global mute, and bit 13 is the only supported phase control (Bus B).
    """
    levels: list[int | float] = []
    state_flags = 0
    for index, strip in enumerate(RUNTIME_MIXER_STRIPS):
        channel = _channel_for_runtime_strip(channels, strip, index)
        # Schema 2 has one canonical representation: the exact six fader
        # levels. Derived dB labels must never overwrite those values.
        levels.append(_compact_level(channel.get("level", 100.0)))
        if _coerce_bool(channel.get("mute", False)):
            state_flags |= 1 << (MIXER_MUTE_FLAG_OFFSET + index)
        if _coerce_bool(channel.get("solo", False)):
            state_flags |= 1 << (MIXER_SOLO_FLAG_OFFSET + index)

    if global_mute:
        state_flags |= MIXER_GLOBAL_MUTE_FLAG
    if bus_b_phase_invert:
        state_flags |= MIXER_BUS_B_PHASE_FLAG
    return [levels, state_flags]


def _channels_from_compact_data(source: Any) -> tuple[list[dict[str, Any]], int] | None:
    """Decode schema-2 mixer data into the rich runtime channel projection."""
    if not isinstance(source, list) or len(source) < 2 or not isinstance(source[0], list):
        return None
    levels = source[0]
    try:
        state_flags = max(0, int(source[1]))
    except (TypeError, ValueError):
        return None

    channels = _runtime_default_channels()
    for index, (channel, strip) in enumerate(zip(channels, RUNTIME_MIXER_STRIPS)):
        level = _compact_level(levels[index] if index < len(levels) else channel["level"])
        channel["level"] = float(level)
        channel["db"] = _storage_level_to_display_db(strip, level)
        channel["mute"] = bool(state_flags & (1 << (MIXER_MUTE_FLAG_OFFSET + index)))
        channel["solo"] = bool(state_flags & (1 << (MIXER_SOLO_FLAG_OFFSET + index)))
        channel["phase"] = bool(state_flags & MIXER_BUS_B_PHASE_FLAG) if strip.get("bus") == "BUSB" else False
    return channels, state_flags


def _is_bus_b_channel(channel: dict[str, Any], index: int) -> bool:
    """Recognise Bus B in rich runtime and older array-derived channel shapes."""
    return (
        _clean_text(channel.get("bus")).upper() == "BUSB"
        or _clean_text(channel.get("strip_id")).lower() == "bus-b-gain"
        or (index == 3 and _clean_text(channel.get("name")).lower() == "bus b")
    )


@dataclass
class Mixer(ACPCommandObject):
    """HoustonObject-backed mixer state plus ACP `MIXER_SET` / `MIXER_GET` support."""

    type: str = "Mixer"
    global_mute: bool = False
    use_ch1: bool = True
    use_ch2: bool = True
    ch1_atten_cb: int = 0
    ch2_atten_cb: int = 0
    channels: list[dict[str, Any]] = field(default_factory=_default_channels)
    hardware_bindings: dict[str, dict[str, Any]] = field(default_factory=dict)
    max_attenuation_cb: int = DEFAULT_MAX_ATTENUATION_CB
    metadata: dict[str, Any] = field(default_factory=dict)
    schema_version: str = CURRENT_SCHEMA_VERSION

    MIXER_SET_OPCODE: ClassVar[int] = 0x20
    MIXER_GET_OPCODE: ClassVar[int] = 0x21
    JSON_INDENT: ClassVar[int | None] = None
    JSON_SEPARATORS: ClassVar[tuple[str, str]] = (",", ":")

    def __post_init__(self) -> None:
        self.global_mute = _coerce_bool(self.global_mute)
        self.use_ch1 = _coerce_bool(self.use_ch1, default=True)
        self.use_ch2 = _coerce_bool(self.use_ch2, default=True)
        self.ch1_atten_cb = _coerce_u16(self.ch1_atten_cb, field_name="ch1_atten_cb")
        self.ch2_atten_cb = _coerce_u16(self.ch2_atten_cb, field_name="ch2_atten_cb")
        self.channels = _normalise_channels(self.channels)
        self.hardware_bindings = _normalise_hardware_bindings(self.hardware_bindings)
        self.max_attenuation_cb = _coerce_u16(self.max_attenuation_cb, field_name="max_attenuation_cb")
        self.metadata = deepcopy(self.metadata) if isinstance(self.metadata, dict) else {}
        phase_enabled = _coerce_bool(self.metadata.get("bus_b_phase_invert", False))
        for index, channel in enumerate(self.channels):
            if _is_bus_b_channel(channel, index):
                channel["phase"] = phase_enabled or _coerce_bool(channel.get("phase", False))
                phase_enabled = bool(channel["phase"])
        self.metadata["bus_b_phase_invert"] = phase_enabled
        self.schema_version = CURRENT_SCHEMA_VERSION
        super().__post_init__()
        self.type = "Mixer"

    @property
    def acp_opcode(self) -> int:
        return self.MIXER_SET_OPCODE

    @property
    def mixer_flags(self) -> int:
        """Return the ACP V1 flags byte for `MIXER_SET` and `MIXER_GET`."""
        value = 0
        if self.global_mute:
            value |= 0x01
        if self.use_ch1:
            value |= 0x02
        if self.use_ch2:
            value |= 0x04
        return value

    @property
    def faders(self) -> list[float]:
        return _legacy_lists_from_channels(self.channels)["faders"]

    @property
    def pans(self) -> list[float]:
        return _legacy_lists_from_channels(self.channels)["pans"]

    @property
    def mutes(self) -> list[bool]:
        return _legacy_lists_from_channels(self.channels)["mutes"]

    @property
    def solos(self) -> list[bool]:
        return _legacy_lists_from_channels(self.channels)["solos"]

    @property
    def phase(self) -> list[bool]:
        return _legacy_lists_from_channels(self.channels)["phase"]

    def channel_by_id(self, channel_id: int) -> dict[str, Any] | None:
        """Return one mixer channel by numeric identifier."""
        for channel in self.channels:
            if int(channel.get("id", 0)) == int(channel_id):
                return channel
        return None

    def channel_by_name(self, name: str) -> dict[str, Any] | None:
        """Return one mixer channel by display name."""
        needle = _clean_text(name).lower()
        for channel in self.channels:
            if _clean_text(channel.get("name")).lower() == needle:
                return channel
        return None

    @classmethod
    def level_to_atten_cb(cls, level: Any, *, max_attenuation_cb: int = DEFAULT_MAX_ATTENUATION_CB) -> int:
        """Convert a 0..100 mixer level into centi-dB attenuation."""
        bounded_level = _clamp_float(level, 0.0, 100.0, fallback=100.0)
        scaled = round((1.0 - (bounded_level / 100.0)) * max(0, int(max_attenuation_cb)))
        return max(0, min(int(max_attenuation_cb), int(scaled)))

    @classmethod
    def atten_cb_to_level(cls, attenuation_cb: Any, *, max_attenuation_cb: int = DEFAULT_MAX_ATTENUATION_CB) -> float:
        """Convert centi-dB attenuation into a 0..100 mixer level."""
        maximum = max(1, int(max_attenuation_cb))
        atten = _coerce_u16(attenuation_cb, field_name="attenuation_cb")
        bounded = max(0, min(maximum, atten))
        return round((1.0 - (bounded / maximum)) * 100.0, 2)

    @classmethod
    def level_to_display_db(cls, level: Any) -> float:
        """Convert a 0..100 runtime mixer level into the displayed dB value."""
        return _level_to_display_db(level)

    @classmethod
    def display_db_to_level(cls, db_value: Any) -> float:
        """Convert a displayed dB value into a runtime mixer level."""
        return _display_db_to_level(db_value)

    @classmethod
    def runtime_level_to_display_db(cls, strip_id: Any, level: Any) -> float:
        """Convert a runtime strip level using that strip's own dB range."""
        strip = _runtime_mixer_strip(strip_id)
        return _strip_level_to_display_db(strip or {}, level)

    @classmethod
    def runtime_display_db_to_level(cls, strip_id: Any, db_value: Any) -> float:
        """Convert a runtime strip dB value into its 0..100 fader level."""
        strip = _runtime_mixer_strip(strip_id)
        return _strip_display_db_to_level(strip or {}, db_value)

    @classmethod
    def runtime_strip(cls, strip_id: Any) -> dict[str, Any] | None:
        """Return one six-strip runtime mixer definition by stable UI identifier."""
        return _runtime_mixer_strip(strip_id)

    @classmethod
    def runtime_default_channels(cls) -> list[dict[str, Any]]:
        """Return the six runtime mixer channels shown by the mixer view."""
        return _runtime_default_channels()

    @classmethod
    def zero_baseline_levels(cls) -> list[dict[str, Any]]:
        """Return the hard-coded runtime mixer zero/baseline level list."""
        return deepcopy(MIXER_ZERO_BASELINE_LEVELS)

    @classmethod
    def zero_baseline_channels(cls) -> list[dict[str, Any]]:
        """Return six runtime mixer channels initialised from the zero baseline."""
        return _zero_baseline_channels()

    def sync_hardware_from_channels(self) -> dict[str, int]:
        """Project the bound GUI channels into `ch1_atten_cb` and `ch2_atten_cb`."""
        resolved: dict[str, int] = {}
        for hardware_channel in ("ch1", "ch2"):
            binding = self.hardware_bindings.get(hardware_channel, {})
            channel = None
            if "channel_id" in binding:
                channel = self.channel_by_id(int(binding["channel_id"]))
            if channel is None and "channel_name" in binding:
                channel = self.channel_by_name(str(binding["channel_name"]))
            if channel is None:
                continue

            attenuation = self.level_to_atten_cb(
                channel.get("level", 100.0),
                max_attenuation_cb=self.max_attenuation_cb,
            )
            if hardware_channel == "ch1":
                self.ch1_atten_cb = attenuation
                self.use_ch1 = True
            else:
                self.ch2_atten_cb = attenuation
                self.use_ch2 = True
            resolved[hardware_channel] = attenuation

        self._sync_firm_data()
        return resolved

    def mixer_set_data(
        self,
        *,
        global_mute: Any | None = None,
        use_ch1: Any | None = None,
        use_ch2: Any | None = None,
        ch1_atten_cb: Any | None = None,
        ch2_atten_cb: Any | None = None,
    ) -> bytes:
        """Build the ACP V1 `MIXER_SET` DATA payload."""
        resolved_mute = self.global_mute if global_mute is None else _coerce_bool(global_mute)
        resolved_use_ch1 = self.use_ch1 if use_ch1 is None else _coerce_bool(use_ch1, default=True)
        resolved_use_ch2 = self.use_ch2 if use_ch2 is None else _coerce_bool(use_ch2, default=True)
        resolved_ch1 = self.ch1_atten_cb if ch1_atten_cb is None else _coerce_u16(ch1_atten_cb, field_name="ch1_atten_cb")
        resolved_ch2 = self.ch2_atten_cb if ch2_atten_cb is None else _coerce_u16(ch2_atten_cb, field_name="ch2_atten_cb")

        flags = 0
        if resolved_mute:
            flags |= 0x01
        if resolved_use_ch1:
            flags |= 0x02
        if resolved_use_ch2:
            flags |= 0x04

        payload = bytearray([flags])
        payload.extend(int(resolved_ch1).to_bytes(2, "little"))
        payload.extend(int(resolved_ch2).to_bytes(2, "little"))
        return bytes(payload)

    def acp_data(self) -> bytes:
        return self.mixer_set_data()

    def build_set_request(
        self,
        *,
        global_mute: Any | None = None,
        use_ch1: Any | None = None,
        use_ch2: Any | None = None,
        ch1_atten_cb: Any | None = None,
        ch2_atten_cb: Any | None = None,
        dest_id: Any | None = None,
        seq: Any | None = None,
        ack_required: bool | None = None,
        cobs: bool | None = None,
    ) -> dict[str, Any]:
        """Build one ACP `MIXER_SET` request packet."""
        return self._build_request(
            opcode=self.MIXER_SET_OPCODE,
            data=self.mixer_set_data(
                global_mute=global_mute,
                use_ch1=use_ch1,
                use_ch2=use_ch2,
                ch1_atten_cb=ch1_atten_cb,
                ch2_atten_cb=ch2_atten_cb,
            ),
            dest_id=dest_id,
            seq=seq,
            ack_required=ack_required,
            cobs=cobs,
        )

    def build_get_request(
        self,
        *,
        dest_id: Any | None = None,
        seq: Any | None = None,
        ack_required: bool | None = None,
        cobs: bool | None = None,
    ) -> dict[str, Any]:
        """Build one ACP `MIXER_GET` request packet."""
        return self._build_request(
            opcode=self.MIXER_GET_OPCODE,
            data=b"",
            dest_id=dest_id,
            seq=seq,
            ack_required=True if ack_required is None else ack_required,
            cobs=cobs,
        )

    def build_acp_request(
        self,
        *,
        dest_id: Any | None = None,
        seq: Any | None = None,
        ack_required: bool | None = None,
        cobs: bool | None = None,
    ) -> dict[str, Any]:
        return self.build_set_request(
            dest_id=dest_id,
            seq=seq,
            ack_required=ack_required,
            cobs=cobs,
        )

    @classmethod
    def decode_get_data(cls, data: Any) -> dict[str, Any]:
        """Decode the response DATA portion of `MIXER_GET`."""
        if isinstance(data, dict) and "data" in data:
            data = data["data"]
        raw = bytes(data or b"")
        if len(raw) != 5:
            raise ValueError("MIXER_GET response DATA must be 5 bytes long.")
        flags = raw[0]
        return {
            "global_mute": bool(flags & 0x01),
            "use_ch1": True,
            "use_ch2": True,
            "ch1_atten_cb": int.from_bytes(raw[1:3], "little"),
            "ch2_atten_cb": int.from_bytes(raw[3:5], "little"),
        }

    def update_from_get_data(self, data: Any) -> dict[str, Any]:
        """Apply one `MIXER_GET` response payload to this object."""
        decoded = self.decode_get_data(data)
        self.global_mute = decoded["global_mute"]
        self.use_ch1 = decoded["use_ch1"]
        self.use_ch2 = decoded["use_ch2"]
        self.ch1_atten_cb = decoded["ch1_atten_cb"]
        self.ch2_atten_cb = decoded["ch2_atten_cb"]
        self._sync_firm_data()
        return decoded

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "Mixer":
        """Build one Mixer from HoustonObject, UI, or legacy array-shaped data."""
        payload = source if isinstance(source, dict) else {}
        compact = (
            _channels_from_compact_data(payload.get("data"))
            if _clean_text(payload.get("schema_version")) == CURRENT_SCHEMA_VERSION
            else None
        )
        compact_flags = compact[1] if compact is not None else 0
        channels = compact[0] if compact is not None else payload.get("channels", payload.get("mixerChannels"))
        if not isinstance(channels, list):
            channels = _channels_from_legacy_arrays(
                payload.get("faders", []),
                payload.get("pans", []),
                payload.get("mutes", []),
                payload.get("solos", []),
                payload.get("phase", []),
            )
        elif compact is None and _clean_text(payload.get("schema_version")) != CURRENT_SCHEMA_VERSION:
            channels = _migrate_legacy_runtime_levels(channels)

        decoded: dict[str, Any] = {}
        if "flags" in payload and ("ch1_atten_cb" in payload or "ch2_atten_cb" in payload):
            try:
                flags = int(payload["flags"])
            except (TypeError, ValueError):
                flags = 0
            decoded = {
                "global_mute": bool(flags & 0x01),
                "use_ch1": bool(flags & 0x02),
                "use_ch2": bool(flags & 0x04),
                "ch1_atten_cb": payload.get("ch1_atten_cb", 0),
                "ch2_atten_cb": payload.get("ch2_atten_cb", 0),
            }
        elif "firm_data" in payload and isinstance(payload["firm_data"], list) and payload["firm_data"]:
            first_packet = payload["firm_data"][0]
            if isinstance(first_packet, dict) and first_packet.get("cmd") is not None:
                raw_data = first_packet.get("data", [])
                if isinstance(raw_data, list) and len(raw_data) == 5:
                    flags = int(raw_data[0])
                    decoded = {
                        "global_mute": bool(flags & 0x01),
                        "use_ch1": bool(flags & 0x02),
                        "use_ch2": bool(flags & 0x04),
                        "ch1_atten_cb": int.from_bytes(bytes(raw_data[1:3]), "little"),
                        "ch2_atten_cb": int.from_bytes(bytes(raw_data[3:5]), "little"),
                    }

        compact_config = payload.get("config") if isinstance(payload.get("config"), dict) else {}
        metadata = deepcopy(payload.get("metadata")) if isinstance(payload.get("metadata"), dict) else {}
        if compact is not None:
            metadata["bus_b_phase_invert"] = bool(compact_flags & MIXER_BUS_B_PHASE_FLAG)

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
            "command_defaults",
            "extra",
            "global_mute",
            "use_ch1",
            "use_ch2",
            "ch1_atten_cb",
            "ch2_atten_cb",
            "channels",
            "mixerChannels",
            "hardware_bindings",
            "max_attenuation_cb",
            "metadata",
            "faders",
            "pans",
            "mutes",
            "solos",
            "phase",
            "flags",
            "schema_version",
            "config",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))
        if isinstance(compact_config.get("extra"), dict):
            extra.update(deepcopy(compact_config["extra"]))

        command_defaults = payload.get("command_defaults", compact_config.get("command_defaults", {}))
        hardware_bindings = payload.get("hardware_bindings", compact_config.get("hardware_bindings", {}))
        max_attenuation_cb = payload.get(
            "max_attenuation_cb",
            compact_config.get("max_attenuation_cb", DEFAULT_MAX_ATTENUATION_CB),
        )
        compact_global_mute = bool(compact_flags & MIXER_GLOBAL_MUTE_FLAG)

        return cls(
            name=str(payload.get("name") or "Mixer"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "Mixer"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            # Schema 2 owns `data` as its compact value encoding rather than
            # as HoustonObject dependency paths. Runtime state is hydrated
            # into `channels` above and re-encoded by `to_dict`.
            data=[] if compact is not None else payload.get("data", []),
            firm_data=payload.get("firm_data"),
            command_defaults=command_defaults,
            extra=extra,
            global_mute=payload.get(
                "global_mute",
                compact_global_mute if compact is not None else decoded.get("global_mute", False),
            ),
            use_ch1=payload.get("use_ch1", decoded.get("use_ch1", True)),
            use_ch2=payload.get("use_ch2", decoded.get("use_ch2", True)),
            ch1_atten_cb=payload.get("ch1_atten_cb", decoded.get("ch1_atten_cb", 0)),
            ch2_atten_cb=payload.get("ch2_atten_cb", decoded.get("ch2_atten_cb", 0)),
            channels=channels,
            hardware_bindings=hardware_bindings,
            max_attenuation_cb=max_attenuation_cb,
            metadata=metadata,
            schema_version=CURRENT_SCHEMA_VERSION,
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise the compact schema-2 mixer document."""
        phase_enabled = _coerce_bool(self.metadata.get("bus_b_phase_invert", False))
        bus_b = next(
            (channel for index, channel in enumerate(self.channels) if _is_bus_b_channel(channel, index)),
            None,
        )
        if bus_b is not None:
            phase_enabled = _coerce_bool(bus_b.get("phase", False))

        self._sync_firm_data()
        payload: dict[str, Any] = {
            "name": self.name,
            "creation_time": self.creation_time,
            "last_save_time": self.last_save_time,
            "type": "Mixer",
            "path": str(self.path or ""),
            "schema_version": CURRENT_SCHEMA_VERSION,
            "data": _compact_data_from_channels(
                self.channels,
                global_mute=bool(self.global_mute),
                bus_b_phase_invert=phase_enabled,
            ),
            "firm_data": deepcopy(self.firm_data),
        }

        metadata = deepcopy(self.metadata)
        metadata.pop("hardware_bindings", None)
        metadata.pop("bus_b_phase_invert", None)
        if metadata:
            payload["metadata"] = metadata

        config: dict[str, Any] = {}
        default_command_defaults = self._normalise_command_defaults({})
        default_bindings = _normalise_hardware_bindings({})
        if self.command_defaults != default_command_defaults:
            config["command_defaults"] = dict(self.command_defaults)
        if self.hardware_bindings != default_bindings:
            config["hardware_bindings"] = deepcopy(self.hardware_bindings)
        if self.max_attenuation_cb != DEFAULT_MAX_ATTENUATION_CB:
            config["max_attenuation_cb"] = self.max_attenuation_cb
        if self.extra:
            config["extra"] = deepcopy(self.extra)
        if config:
            payload["config"] = config
        return payload

    def to_library_dict(self) -> dict[str, Any]:
        """Hydrate schema 2 for MixerPage and other runtime API consumers."""
        payload = self.to_dict()
        compact = _channels_from_compact_data(payload["data"])
        channels = compact[0] if compact is not None else deepcopy(self.channels)
        metadata = deepcopy(self.metadata)
        metadata.pop("hardware_bindings", None)
        metadata["bus_b_phase_invert"] = bool(
            payload["data"][1] & MIXER_BUS_B_PHASE_FLAG
        )
        payload.update(
            {
                "channels": channels,
                "global_mute": bool(self.global_mute),
                "use_ch1": bool(self.use_ch1),
                "use_ch2": bool(self.use_ch2),
                "ch1_atten_cb": self.ch1_atten_cb,
                "ch2_atten_cb": self.ch2_atten_cb,
                "metadata": metadata,
            }
        )
        return payload

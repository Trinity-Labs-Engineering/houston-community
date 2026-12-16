"""HoustonObject type for footswitch state, LED control, and GUI bindings."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any

from ._acp_common import ACPCommandObject, _clean_text, _coerce_bool, _coerce_byte, _coerce_rgb


GESTURE_ORDER = ("tap", "hold_1", "hold_2", "hold_3")
KEY_LAYERS = {
    "tap": "12345",
    "hold_1": "qwert",
    "hold_2": "asdfg",
    "hold_3": "zxcvb",
}
LED_COLOUR_RGB = {
    "red": (239, 68, 68),
    "green": (34, 197, 94),
    "orange": (249, 115, 22),
    "blue": (59, 130, 246),
    "purple": (168, 85, 247),
    "cyan": (6, 182, 212),
    "white": (255, 255, 255),
    "off": (0, 0, 0),
}
DEFAULT_LED_COLOURS = {
    1: "red",
    2: "green",
    3: "orange",
    4: "blue",
    5: "purple",
}
DEFAULT_HOLD_SECONDS = 1.0


def _slug(value: str) -> str:
    """Create one action-like token from human-readable text."""
    compact = "".join(char.lower() if char.isalnum() else "_" for char in str(value))
    while "__" in compact:
        compact = compact.replace("__", "_")
    return compact.strip("_") or "unassigned"


def _titleise_action(value: str) -> str:
    """Create one label from a snake-like action token."""
    parts = [part for part in str(value).replace("-", "_").split("_") if part]
    if not parts:
        return "Unassigned"
    return " ".join(part.upper() if part.isdigit() else part.capitalize() for part in parts)


def _normalise_switch_id(value: Any) -> int:
    """Coerce one switch identifier into the supported 1..5 range."""
    try:
        switch_id = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("switch_id must be an integer in the range 1..5.") from exc
    if switch_id < 1 or switch_id > 5:
        raise ValueError("switch_id must be an integer in the range 1..5.")
    return switch_id


def _normalise_led_mode(value: Any) -> str:
    """Normalise one LED mode token."""
    text = _clean_text(value).lower().replace("-", "_").replace(" ", "_")
    if not text:
        return "steady"
    aliases = {
        "solid": "steady",
        "blackout": "all_off",
        "all_leds_off": "all_off",
        "off_all": "all_off",
        "pulse_source_utility": "pulse_source",
    }
    return aliases.get(text, text)


def _normalise_led_colour_name(value: Any, switch_id: int) -> str:
    """Normalise one persisted LED colour label."""
    text = _clean_text(value).lower()
    if text in LED_COLOUR_RGB:
        return text
    return DEFAULT_LED_COLOURS[switch_id]


def _binding(label: str, action: str | None = None, **metadata: Any) -> dict[str, Any]:
    """Build one action binding payload."""
    binding = {
        "action": action or _slug(label),
        "label": label,
    }
    binding.update({key: value for key, value in metadata.items() if value is not None})
    return binding


def _normalise_binding_payload(value: Any) -> dict[str, Any] | None:
    """Normalise one gesture binding payload."""
    if value is None:
        return None
    if isinstance(value, dict):
        binding = deepcopy(value)
        if "action" not in binding and "assignment" in binding:
            binding["action"] = _slug(str(binding["assignment"]))
        if "label" not in binding:
            if "assignment" in binding:
                binding["label"] = str(binding["assignment"])
            elif "action" in binding:
                binding["label"] = _titleise_action(str(binding["action"]))
        return binding

    label = str(value).strip()
    if not label:
        return None
    return _binding(label)


def _default_page_bindings(switch_id: int) -> dict[str, dict[str, dict[str, Any] | None]]:
    """Return the default per-page action map inspired by Houston 0.8."""
    jam_tap = _binding(f"Select Preset {switch_id}", "activate_preset", slot=switch_id)
    jam_hold = {
        1: _binding("Previous Song", "previous_song"),
        2: _binding("Next Song", "next_song"),
        3: _binding("Toggle Recorder", "toggle_recorder"),
        4: _binding("Toggle Global Mute", "toggle_global_mute"),
        5: _binding("Toggle Tuner", "toggle_tuner"),
    }[switch_id]
    recorder_tap = {
        1: _binding("Toggle Recorder", "toggle_recorder"),
        2: _binding("Toggle Loop / One Shot", "toggle_loop_one_shot"),
        3: _binding("Clear Recording", "clear_recording", confirm=True),
        4: _binding("Toggle Play / Pause", "toggle_play_pause"),
        5: _binding("Toggle Record", "toggle_record"),
    }[switch_id]
    manager_tap = {
        1: _binding("Scroll Back Three Tiles", "scroll_back_tiles", count=3),
        2: _binding("Scroll Forward Three Tiles", "scroll_forward_tiles", count=3),
        3: _binding("Select Left Tile", "select_manager_tile", position="left"),
        4: _binding("Select Middle Tile", "select_manager_tile", position="middle"),
        5: _binding("Select Right Tile", "select_manager_tile", position="right"),
    }[switch_id]

    return {
        "default": {
            "tap": jam_tap,
            "hold_1": jam_hold,
            "hold_2": None,
            "hold_3": None,
        },
        "jam": {
            "tap": jam_tap,
            "hold_1": jam_hold,
            "hold_2": None,
            "hold_3": None,
        },
        "recorder": {
            "tap": recorder_tap,
            "hold_1": _binding(f"Activate Preset {switch_id}", "activate_preset", slot=switch_id),
            "hold_2": None,
            "hold_3": None,
        },
        "manager": {
            "tap": manager_tap,
            "hold_1": _binding("Open Footswitch Config", "open_footswitch_config"),
            "hold_2": None,
            "hold_3": None,
        },
    }


def _normalise_page_bindings(source: Any, switch_id: int) -> dict[str, dict[str, dict[str, Any] | None]]:
    """Normalise one per-page gesture binding map."""
    defaults = _default_page_bindings(switch_id)
    if not isinstance(source, dict):
        return defaults

    bindings = deepcopy(defaults)
    for raw_page, raw_page_bindings in source.items():
        page = _clean_text(raw_page).lower() or "default"
        if page not in bindings:
            bindings[page] = {gesture: None for gesture in GESTURE_ORDER}

        if not isinstance(raw_page_bindings, dict):
            continue
        for gesture in GESTURE_ORDER:
            if gesture not in raw_page_bindings:
                continue
            bindings[page][gesture] = _normalise_binding_payload(raw_page_bindings[gesture])
    return bindings


def _normalise_timing_profile(source: Any) -> dict[str, Any]:
    """Normalise one footswitch timing profile."""
    payload = dict(source) if isinstance(source, dict) else {}
    hold_base_seconds = float(payload.get("hold_base_seconds", payload.get("holdDurationSeconds", DEFAULT_HOLD_SECONDS)))
    if hold_base_seconds <= 0:
        hold_base_seconds = DEFAULT_HOLD_SECONDS
    hold_base_ms = max(100, int(round(hold_base_seconds * 1000)))
    tap_max_ms = max(50, int(round(float(payload.get("tap_max_ms", min(300, hold_base_ms * 0.25))))))
    debounce_ms = max(1, int(round(float(payload.get("debounce_ms", 35)))))
    combo_window_ms = max(debounce_ms, int(round(float(payload.get("combo_window_ms", 180)))))
    return {
        "debounce_ms": debounce_ms,
        "tap_max_ms": tap_max_ms,
        "hold_base_seconds": hold_base_ms / 1000.0,
        "hold_1_ms": int(payload.get("hold_1_ms", hold_base_ms)),
        "hold_2_ms": int(payload.get("hold_2_ms", hold_base_ms * 2)),
        "hold_3_ms": int(payload.get("hold_3_ms", hold_base_ms * 3)),
        "combo_window_ms": combo_window_ms,
    }


def _default_keyboard_mapping(switch_id: int) -> dict[str, str]:
    """Return the canonical keyboard-emulation map for one switch."""
    index = switch_id - 1
    return {gesture: keys[index] for gesture, keys in KEY_LAYERS.items()}


def _normalise_keyboard_mapping(source: Any, switch_id: int) -> dict[str, str]:
    """Normalise one keyboard mapping payload."""
    mapping = _default_keyboard_mapping(switch_id)
    if not isinstance(source, dict):
        return mapping
    for gesture in GESTURE_ORDER:
        value = _clean_text(source.get(gesture))
        if value:
            mapping[gesture] = value[0]
    return mapping


@dataclass
class Footswitch(ACPCommandObject):
    """HoustonObject-backed footswitch LED and page-binding configuration."""

    type: str = "Footswitch"
    switch_id: int = 1
    switch_label: str = ""
    enabled: bool = True
    pressed: bool = False
    led_mode: str = "steady"
    led_color: str = ""
    led_rgb: tuple[int, int, int] | list[int] = field(default_factory=tuple)
    pulse_state: dict[str, Any] = field(default_factory=dict)
    page_bindings: dict[str, dict[str, dict[str, Any] | None]] = field(default_factory=dict)
    timing_profile: dict[str, Any] = field(default_factory=dict)
    keyboard_mapping: dict[str, str] = field(default_factory=dict)
    metadata: dict[str, Any] = field(default_factory=dict)

    LED_SET_OPCODE = 0x12
    FOOTSW_EVENT_OPCODE = 0x34

    def __post_init__(self) -> None:
        self.switch_id = _normalise_switch_id(self.switch_id)
        self.switch_label = _clean_text(self.switch_label) or f"FS {self.switch_id}"
        self.enabled = _coerce_bool(self.enabled, default=True)
        self.pressed = _coerce_bool(self.pressed, default=False)
        self.led_mode = _normalise_led_mode(self.led_mode)
        self.led_color = _normalise_led_colour_name(self.led_color, self.switch_id)
        self.led_rgb = _coerce_rgb(
            self.led_rgb if self.led_rgb else LED_COLOUR_RGB[self.led_color],
            fallback=LED_COLOUR_RGB[self.led_color],
        )
        self.pulse_state = deepcopy(self.pulse_state) if isinstance(self.pulse_state, dict) else {}
        self.pulse_state.setdefault("enabled", self.led_mode == "pulse")
        self.pulse_state.setdefault("rate_bpm", 120)
        self.pulse_state.setdefault("use_current_color", True)
        self.pulse_state.setdefault("send_rgb", False)
        self.page_bindings = _normalise_page_bindings(self.page_bindings, self.switch_id)
        self.timing_profile = _normalise_timing_profile(self.timing_profile)
        self.keyboard_mapping = _normalise_keyboard_mapping(self.keyboard_mapping, self.switch_id)
        self.metadata = deepcopy(self.metadata) if isinstance(self.metadata, dict) else {}
        self.metadata.setdefault("switch_id", self.switch_id)
        self.metadata.setdefault("keyboard_mapping", deepcopy(self.keyboard_mapping))
        super().__post_init__()
        self.type = "Footswitch"

    @property
    def acp_opcode(self) -> int:
        return self.LED_SET_OPCODE

    @property
    def led_colour(self) -> str:
        """Compatibility alias for British spelling."""
        return self.led_color

    @led_colour.setter
    def led_colour(self, value: str) -> None:
        self.led_color = _normalise_led_colour_name(value, self.switch_id)

    @property
    def hold_duration_seconds(self) -> float:
        """Return the base hold duration in seconds."""
        return float(self.timing_profile.get("hold_base_seconds", DEFAULT_HOLD_SECONDS))

    def binding_for(self, page: str, gesture: str) -> dict[str, Any] | None:
        """Return the configured binding for one page and gesture."""
        page_token = _clean_text(page).lower() or "default"
        gesture_token = _clean_text(gesture).lower()
        if gesture_token not in GESTURE_ORDER:
            raise ValueError(f"Unsupported footswitch gesture: {gesture}")
        return (
            self.page_bindings.get(page_token, {}).get(gesture_token)
            or self.page_bindings.get("default", {}).get(gesture_token)
        )

    def encode_event_byte(self, pressed: bool | None = None) -> int:
        """Encode one FOOTSW_EVENT data byte for this switch."""
        is_pressed = self.pressed if pressed is None else _coerce_bool(pressed)
        return self.switch_id | (0x08 if is_pressed else 0x00)

    @classmethod
    def decode_event_byte(cls, value: Any) -> dict[str, Any]:
        """Decode one FOOTSW_EVENT data byte."""
        encoded = _coerce_byte(value)
        switch_id = encoded & 0x07
        if switch_id < 1 or switch_id > 5:
            raise ValueError(f"Invalid FOOTSW_EVENT switch id: {switch_id}.")
        is_pressed = bool(encoded & 0x08)
        return {
            "switch_id": switch_id,
            "pressed": is_pressed,
            "edge": "PRESS" if is_pressed else "RELEASE",
            "key": KEY_LAYERS["tap"][switch_id - 1],
        }

    def led_opcode(self, mode: str | None = None) -> int:
        """Return the ACP LED opcode for the selected mode."""
        resolved_mode = _normalise_led_mode(self.led_mode if mode is None else mode)
        if resolved_mode in {"steady", "off"}:
            return self.switch_id
        if resolved_mode == "pulse":
            return 0x08 + self.switch_id
        if resolved_mode == "noop":
            return 0x00
        if resolved_mode == "animation_1":
            return 0x06
        if resolved_mode == "animation_2":
            return 0x07
        if resolved_mode == "pulse_source":
            return 0x08
        if resolved_mode == "animation_3":
            return 0x0E
        if resolved_mode == "all_off":
            return 0x0F
        raise ValueError(f"Unsupported footswitch LED mode: {resolved_mode}.")

    def led_data(self, *, mode: str | None = None, rgb: Any | None = None) -> bytes:
        """Build the LED_SET DATA payload bytes for this footswitch."""
        resolved_mode = _normalise_led_mode(self.led_mode if mode is None else mode)
        led_op = self.led_opcode(resolved_mode)

        if resolved_mode == "off":
            resolved_rgb = (0, 0, 0)
        elif rgb is not None:
            resolved_rgb = _coerce_rgb(rgb, fallback=self.led_rgb)
        else:
            resolved_rgb = tuple(self.led_rgb)

        payload = [led_op]
        if resolved_mode in {"steady", "off"}:
            payload.extend(resolved_rgb)
        elif resolved_mode == "pulse":
            send_rgb = rgb is not None or _coerce_bool(self.pulse_state.get("send_rgb", False))
            if send_rgb:
                payload.extend(resolved_rgb)
        elif resolved_mode == "pulse_source":
            if rgb is not None:
                payload.extend(resolved_rgb)
        return bytes(payload)

    def acp_data(self) -> bytes:
        return self.led_data()

    def build_led_request(
        self,
        *,
        mode: str | None = None,
        rgb: Any | None = None,
        dest_id: Any | None = None,
        seq: Any | None = None,
        ack_required: bool | None = None,
        cobs: bool | None = None,
    ) -> dict[str, Any]:
        """Build one ACP `LED_SET` request packet."""
        return self._build_request(
            opcode=self.LED_SET_OPCODE,
            data=self.led_data(mode=mode, rgb=rgb),
            dest_id=dest_id,
            seq=seq,
            ack_required=ack_required,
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
        return self.build_led_request(
            dest_id=dest_id,
            seq=seq,
            ack_required=ack_required,
            cobs=cobs,
        )

    @classmethod
    def decode_led_data(cls, data: Any) -> dict[str, Any]:
        """Decode one LED_SET DATA payload."""
        if isinstance(data, dict) and "data" in data:
            data = data["data"]
        raw = bytes(data or b"")
        if len(raw) not in {1, 4}:
            raise ValueError("LED_SET data must be 1 or 4 bytes long.")

        led_op = raw[0]
        rgb = tuple(raw[1:4]) if len(raw) == 4 else None
        if 0x01 <= led_op <= 0x05:
            return {
                "switch_id": led_op,
                "led_mode": "steady",
                "led_rgb": rgb or LED_COLOUR_RGB[DEFAULT_LED_COLOURS[led_op]],
            }
        if 0x09 <= led_op <= 0x0D:
            return {
                "switch_id": led_op - 0x08,
                "led_mode": "pulse",
                "led_rgb": rgb,
            }
        shared_modes = {
            0x00: "noop",
            0x06: "animation_1",
            0x07: "animation_2",
            0x08: "pulse_source",
            0x0E: "animation_3",
            0x0F: "all_off",
        }
        if led_op not in shared_modes:
            raise ValueError(f"Unknown LED opcode: 0x{led_op:02X}.")
        return {
            "switch_id": 1,
            "led_mode": shared_modes[led_op],
            "led_rgb": rgb,
        }

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "Footswitch":
        """Build one Footswitch from HoustonObject or LED-payload data."""
        payload = source if isinstance(source, dict) else {}

        decoded_led = {}
        if "led_op" in payload:
            decoded_led = cls.decode_led_data(
                [payload["led_op"], *(list(payload.get("led_rgb", []))[:3])]
                if payload.get("led_rgb") is not None
                else [payload["led_op"]]
            )
        elif "firm_data" in payload and isinstance(payload["firm_data"], list) and payload["firm_data"]:
            first_packet = payload["firm_data"][0]
            if isinstance(first_packet, dict) and first_packet.get("cmd") is not None:
                try:
                    decoded_led = cls.decode_led_data(first_packet.get("data", []))
                except Exception:
                    decoded_led = {}

        assignment = _clean_text(payload.get("assignment"))
        simple_switch_binding = (
            {"default": {"tap": _binding(assignment)}} if assignment else {}
        )
        merged_page_bindings = deepcopy(payload.get("page_bindings", {})) if isinstance(payload.get("page_bindings"), dict) else {}
        if simple_switch_binding:
            merged_page_bindings.setdefault("default", {}).setdefault("tap", simple_switch_binding["default"]["tap"])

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
            "switch_id",
            "switch_label",
            "enabled",
            "pressed",
            "led_mode",
            "led_color",
            "led_colour",
            "led_rgb",
            "rgb",
            "colour",
            "color",
            "led_op",
            "pulse_state",
            "page_bindings",
            "timing_profile",
            "holdDurationSeconds",
            "keyboard_mapping",
            "metadata",
            "assignment",
            "ledColor",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        switch_id = payload.get("switch_id", decoded_led.get("switch_id", 1))
        led_color = payload.get("led_color", payload.get("led_colour", payload.get("ledColor", "")))
        led_rgb = payload.get("led_rgb", payload.get("rgb", payload.get("colour", payload.get("color", decoded_led.get("led_rgb")))))
        led_mode = payload.get("led_mode", decoded_led.get("led_mode", "steady"))

        return cls(
            name=str(payload.get("name") or f"Footswitch {switch_id}"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "Footswitch"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            command_defaults=payload.get("command_defaults", {}),
            extra=extra,
            switch_id=switch_id,
            switch_label=payload.get("switch_label", ""),
            enabled=payload.get("enabled", True),
            pressed=payload.get("pressed", False),
            led_mode=led_mode,
            led_color=led_color,
            led_rgb=led_rgb if led_rgb is not None else (),
            pulse_state=payload.get("pulse_state", {}),
            page_bindings=merged_page_bindings,
            timing_profile=payload.get(
                "timing_profile",
                {"hold_base_seconds": payload.get("holdDurationSeconds", DEFAULT_HOLD_SECONDS)},
            ),
            keyboard_mapping=payload.get("keyboard_mapping", {}),
            metadata=payload.get("metadata", {}),
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise this object as a HoustonObject document."""
        payload = super().to_dict()
        payload["switch_id"] = self.switch_id
        payload["switch_label"] = self.switch_label
        payload["enabled"] = bool(self.enabled)
        payload["pressed"] = bool(self.pressed)
        payload["led_mode"] = self.led_mode
        payload["led_color"] = self.led_color
        payload["led_colour"] = self.led_color
        payload["ledColor"] = self.led_color
        payload["led_rgb"] = list(self.led_rgb)
        payload["led_op"] = self.led_opcode()
        payload["pulse_state"] = deepcopy(self.pulse_state)
        payload["page_bindings"] = deepcopy(self.page_bindings)
        payload["timing_profile"] = deepcopy(self.timing_profile)
        payload["holdDurationSeconds"] = self.hold_duration_seconds
        payload["keyboard_mapping"] = deepcopy(self.keyboard_mapping)
        payload["assignment"] = (
            (self.binding_for("default", "tap") or {}).get("label")
            or (self.binding_for("jam", "tap") or {}).get("label")
            or ""
        )
        payload["metadata"] = deepcopy(self.metadata)
        payload["extra"] = deepcopy(self.extra)
        return payload

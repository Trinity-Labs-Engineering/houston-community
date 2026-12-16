"""HoustonObject type for physical-loop firmware command ownership."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any

from ._route_common import (
    AudioRouteObject,
    _clean_text,
    _coerce_bool,
    route_slot_code_map,
    route_slot_inverse_map,
)
from .route_contract import (
    MAX_ROUTE_SLOTS,
    decode_route_slot_fields,
    encode_route_slot_fields,
    normalise_route_slots,
)


def _normalise_slot_list(source: Any, *, field_name: str, capacity: int) -> list[int]:
    """Normalise one bus slot list into a compact ordered loop-ID list."""
    if source is None:
        return []

    raw_values: list[Any]
    if isinstance(source, str):
        text = _clean_text(source)
        if not text:
            return []
        compact = text.replace(",", " ").replace("|", " ").replace("-", " ")
        if " " not in compact and compact.isdigit():
            raw_values = list(compact)
        else:
            raw_values = [token for token in compact.split() if token]
    elif isinstance(source, (list, tuple, set)):
        raw_values = list(source)
    else:
        raw_values = [source]

    slots: list[int] = []
    for raw_value in raw_values:
        try:
            slot_id = int(raw_value)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"{field_name} contains a non-numeric slot: {raw_value!r}.") from exc

        if slot_id == 0:
            continue
        if slot_id < 1 or slot_id > 5:
            raise ValueError(f"{field_name} supports loop IDs 1..5 only.")
        slots.append(slot_id)

    if len(slots) > capacity:
        raise ValueError(f"{field_name} supports at most {capacity} active slots.")
    if len(slots) != len(set(slots)):
        raise ValueError(f"{field_name} cannot contain duplicate loop IDs.")
    return slots


def _normalise_bypass_map(source: Any) -> dict[str, bool]:
    """Normalise one optional per-loop bypass map."""
    if not isinstance(source, dict):
        return {}

    bypass_map: dict[str, bool] = {}
    for raw_key, raw_value in source.items():
        try:
            slot_id = int(raw_key)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"loop_bypass keys must be numeric loop IDs: {raw_key!r}.") from exc
        if slot_id < 1 or slot_id > 5:
            raise ValueError("loop_bypass keys must be in the range 1..5.")
        bypass_map[str(slot_id)] = _coerce_bool(raw_value)
    return bypass_map


def _slot_string(bus_a_slots: list[int], bus_b_slots: list[int]) -> str:
    """Encode bus slot lists into the canonical `AAAAABBB` string."""
    bus_a = "".join(str(slot_id) for slot_id in bus_a_slots).ljust(5, "0")
    bus_b = "".join(str(slot_id) for slot_id in bus_b_slots).ljust(3, "0")
    return f"{bus_a}{bus_b}"


def _mapped_slot_string(
    bus_a_slots: list[int],
    bus_b_slots: list[int],
    loop_bypass: dict[str, bool],
) -> str:
    """Return the firmware state string with route anchors compacted per bus.

    Digits 1 and 2 are assigned L1/VL1 and L2/VL2 anchors, not physical
    engagement flags. They remain in the topology until removed from the bus;
    route misc carries their independent physical bypass state.
    """
    def included(loop_id: int) -> bool:
        return loop_id in {1, 2} or not loop_bypass.get(str(loop_id), False)

    bus_a = "".join(str(loop_id) for loop_id in bus_a_slots if included(loop_id)).ljust(5, "0")
    bus_b = "".join(str(loop_id) for loop_id in bus_b_slots if included(loop_id)).ljust(3, "0")
    return f"{bus_a}{bus_b}"


def _decode_slot_string(source: str) -> tuple[list[int], list[int]]:
    """Decode one canonical `AAAAABBB` slot string."""
    slot_text = _clean_text(source)
    if len(slot_text) != 8 or any(char not in "012345" for char in slot_text):
        raise ValueError("slot_string must be eight digits using loop IDs 0..5.")

    bus_a_slots = [int(char) for char in slot_text[:5] if char != "0"]
    bus_b_slots = [int(char) for char in slot_text[5:] if char != "0"]
    if len(set(bus_a_slots + bus_b_slots)) != len(bus_a_slots) + len(bus_b_slots):
        raise ValueError("slot_string cannot assign the same loop ID to both buses.")
    return bus_a_slots, bus_b_slots


@dataclass
class Loops(AudioRouteObject):
    """Ordered physical loop assignment command component."""

    type: str = "Loops"
    bus_a_slots: list[int] = field(default_factory=list)
    bus_b_slots: list[int] = field(default_factory=list)
    preserve_existing_order: bool = False
    loop_bypass: dict[str, bool] = field(default_factory=dict)

    ROUTE_FIELD = "route_slots"
    NO_CHANGE_CODE = 0x00
    MAX_ROUTE_CODE = MAX_ROUTE_SLOTS

    def __post_init__(self) -> None:
        self.bus_a_slots = _normalise_slot_list(self.bus_a_slots, field_name="bus_a_slots", capacity=5)
        self.bus_b_slots = _normalise_slot_list(self.bus_b_slots, field_name="bus_b_slots", capacity=3)
        if len(set(self.bus_a_slots + self.bus_b_slots)) != len(self.bus_a_slots) + len(self.bus_b_slots):
            raise ValueError("A loop ID may appear only once across Bus A and Bus B.")
        if len(self.bus_a_slots) + len(self.bus_b_slots) > 5:
            raise ValueError("ACP V1 route slots support at most five active loops.")
        self.preserve_existing_order = _coerce_bool(self.preserve_existing_order)
        self.loop_bypass = _normalise_bypass_map(self.loop_bypass)
        super().__post_init__()
        self.type = "Loops"

    @property
    def slot_string(self) -> str:
        """Return the canonical `AAAAABBB` arrangement string."""
        return _slot_string(self.bus_a_slots, self.bus_b_slots)

    @property
    def arrangement_index(self) -> int | None:
        """Return the zero-based arrangement-table index, if explicit."""
        if self.preserve_existing_order:
            return None
        return self.route_slots - 1

    @property
    def route_slots(self) -> int:
        """Return the logical ACP route-slot index."""
        if self.preserve_existing_order:
            return self.NO_CHANGE_CODE

        mapped_slot_string = _mapped_slot_string(self.bus_a_slots, self.bus_b_slots, self.loop_bypass)
        slot_code = route_slot_inverse_map().get(mapped_slot_string)
        if slot_code is None:
            raise ValueError(
                f"Unsupported loop arrangement for ACP V1: {mapped_slot_string}."
            )
        return slot_code

    @property
    def route_byte(self) -> int:
        return self.route_slots

    @property
    def state_code(self) -> str:
        """Return the physical-loop `AAAAABBB` state code."""
        return self.slot_string

    @property
    def firmware_state_code(self) -> str:
        """Return the ACP-encodable dense `AAAAABBB` state code."""
        return _mapped_slot_string(self.bus_a_slots, self.bus_b_slots, self.loop_bypass)

    def firmware_commands(self) -> list[dict[str, Any]]:
        """Return the native route fragment that restores this loop-slot state."""
        return [self.route_fragment()]

    def route_fragment(self) -> dict[str, Any]:
        """Build the persisted fragment for this physical loop state."""
        fragment: dict[str, Any] = {
            "kind": self.FRAGMENT_KIND,
            "component": self.ROUTE_FIELD,
            "state_code": self.firmware_state_code,
        }
        try:
            route_slots = self.route_slots
        except ValueError as exc:
            fragment.update(
                {
                    "route_bytes": [],
                    "route_slots": None,
                    "route_state_error": str(exc),
                }
            )
        else:
            slot_byte, misc_byte = encode_route_slot_fields(route_slots, 0)
            fragment.update(
                {
                    "route_bytes": [slot_byte] if misc_byte == 0 else [],
                    "route_slots": route_slots,
                }
            )
        return fragment

    def _sync_firm_data(self) -> None:
        """Refresh `firm_data` to match the native route fragment state."""
        self.firm_data = [self.route_fragment()]

    @classmethod
    def decode_route_slots(cls, value: Any) -> dict[str, Any]:
        """Decode one logical ACP route-slot index into object fields."""
        route_slots = normalise_route_slots(value, allow_no_change=True)
        if route_slots == cls.NO_CHANGE_CODE:
            return {
                "bus_a_slots": [],
                "bus_b_slots": [],
                "preserve_existing_order": True,
                "slot_string": "00000000",
            }
        if route_slots > cls.MAX_ROUTE_CODE:
            raise ValueError(
                f"route_slots value {route_slots} is reserved."
            )

        slot_text = route_slot_code_map().get(route_slots)
        if slot_text is None:
            raise ValueError(f"Unknown ACP route_slots code: {route_slots}.")
        bus_a_slots, bus_b_slots = _decode_slot_string(slot_text)
        return {
            "bus_a_slots": bus_a_slots,
            "bus_b_slots": bus_b_slots,
            "preserve_existing_order": False,
            "slot_string": slot_text,
        }

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "Loops":
        """Build one Loops object from HoustonObject or route-code payload data."""
        payload = source if isinstance(source, dict) else {}
        route_slots_value: Any | None = payload.get("route_slots")
        if route_slots_value is None:
            route_bytes = payload.get("route_bytes")
            if isinstance(route_bytes, (bytes, bytearray, memoryview)):
                route_bytes = list(bytes(route_bytes))
            if isinstance(route_bytes, tuple):
                route_bytes = list(route_bytes)
            if isinstance(route_bytes, list):
                if len(route_bytes) >= 3:
                    route_slots_value, _ = decode_route_slot_fields(route_bytes[1], route_bytes[2])
                elif len(route_bytes) >= 1:
                    route_slots_value = route_bytes[0]

        decoded = cls.decode_route_slots(route_slots_value) if route_slots_value is not None else {}

        explicit_slot_string = payload.get("slot_string", payload.get("state_code"))
        if explicit_slot_string is not None:
            bus_a_slots, bus_b_slots = _decode_slot_string(str(explicit_slot_string))
            decoded = {
                "bus_a_slots": bus_a_slots,
                "bus_b_slots": bus_b_slots,
                "preserve_existing_order": False,
                "slot_string": explicit_slot_string,
            }

        def pick(*names: str, default: Any = None) -> Any:
            for name in names:
                if name in payload:
                    return payload[name]
            return default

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
            "route_defaults",
            "extra",
            "route_slots",
            "route_bytes",
            "slot_string",
            "state_code",
            "bus_a_slots",
            "bus_b_slots",
            "bus_a",
            "bus_b",
            "a_slots",
            "b_slots",
            "preserve_existing_order",
            "no_change",
            "leave_unchanged",
            "loop_bypass",
            "bypass_map",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        has_explicit_slot_fields = any(
            key in payload
            for key in (
                "route_slots",
                "route_bytes",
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
        preserve_default = decoded.get("preserve_existing_order", False)

        return cls(
            name=str(payload.get("name") or "Loops"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "Loops"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            route_defaults=payload.get("route_defaults", {}),
            extra=extra,
            bus_a_slots=pick("bus_a_slots", "bus_a", "a_slots", default=decoded.get("bus_a_slots", [])),
            bus_b_slots=pick("bus_b_slots", "bus_b", "b_slots", default=decoded.get("bus_b_slots", [])),
            preserve_existing_order=pick(
                "preserve_existing_order",
                "no_change",
                "leave_unchanged",
                default=preserve_default,
            ),
            loop_bypass=pick("loop_bypass", "bypass_map", default={}),
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise this object as a HoustonObject document."""
        self._sync_firm_data()
        try:
            route_slots: int | None = self.route_slots
            slot_byte, misc_byte = encode_route_slot_fields(route_slots, 0)
            route_bytes = [slot_byte] if misc_byte == 0 else []
        except ValueError:
            route_slots = None
            route_bytes = []
        return {
            "name": self.name,
            "creation_time": self.creation_time,
            "last_save_time": self.last_save_time,
            "type": self.type,
            "path": self.path,
            "c1": self.c1,
            "c2": self.c2,
            "data": list(self.data),
            "firm_data": deepcopy(self.firm_data) if self.firm_data is not None else None,
            "route_defaults": dict(self.route_defaults),
            "route_slots": route_slots,
            "route_bytes": route_bytes,
            "slot_string": self.slot_string,
            "state_code": self.firmware_state_code,
            "bus_a_slots": list(self.bus_a_slots),
            "bus_b_slots": list(self.bus_b_slots),
            "preserve_existing_order": self.preserve_existing_order,
            "loop_bypass": dict(self.loop_bypass),
            "extra": deepcopy(self.extra),
        }

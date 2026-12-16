"""HoustonObject type for combined native firmware route state."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any

from ._route_common import AudioRouteObject, _coerce_bool, _coerce_byte, route_slot_inverse_map
from .iov import (
    DEFAULT_OUTPUT_BASE_PAIR,
    IOV,
    _normalise_bus_select,
    _normalise_jack_select,
    _normalise_output_base_pair,
    _normalise_output_select,
)
from .loops import (
    Loops,
    _mapped_slot_string,
    _normalise_bypass_map,
    _normalise_slot_list,
    _slot_string,
)
from .route_contract import (
    LOOP_1_PHYSICAL_BYPASS_MASK,
    LOOP_2_PHYSICAL_BYPASS_MASK,
    LOOP_6_BYPASS_MASK,
    LOOP_7_BYPASS_MASK,
    decode_route_slot_fields,
    encode_route_slot_fields,
    normalise_full_route,
    normalise_route_misc,
    normalise_route_slots,
    normalise_virtual_route,
    normalise_physical_order,
    physical_order_fields,
)


def _normalise_reserved_bits(value: Any) -> int:
    """Normalise legacy reserved route bits without a separate misc model."""
    if value is None:
        return 0
    parsed = int(value, 16) if isinstance(value, str) and str(value).lower().startswith("0x") else int(value)
    if parsed < 0 or parsed > 0x0F:
        raise ValueError("reserved_bits must fit in the high nibble (0..15).")
    if parsed != 0:
        raise ValueError("reserved_bits must remain 0 in legacy ACP route data.")
    return parsed


def _coerce_u24(value: Any) -> int:
    """Coerce one value into an unsigned 24-bit integer."""
    if isinstance(value, bool):
        parsed = int(value)
    elif isinstance(value, int):
        parsed = value
    elif isinstance(value, float) and value.is_integer():
        parsed = int(value)
    elif isinstance(value, str):
        text = value.strip().lower()
        if not text:
            raise ValueError("route_firmware cannot be empty.")
        base = 16 if text.startswith("0x") else 10
        parsed = int(text, base)
    else:
        raise ValueError(f"Cannot coerce 24-bit value from: {value!r}")

    if parsed < 0 or parsed > 0xFFFFFF:
        raise ValueError("route_firmware must be in the range 0..0xFFFFFF.")
    return parsed


def _bytes_from_value(value: Any, *, expected_length: int) -> tuple[int, ...] | None:
    """Parse one byte sequence from list/tuple/bytes or a hex text token."""
    raw_values: list[Any] | None = None
    if isinstance(value, (bytes, bytearray, memoryview)):
        raw_values = list(bytes(value))
    elif isinstance(value, tuple):
        raw_values = list(value)
    elif isinstance(value, list):
        raw_values = list(value)
    elif isinstance(value, str):
        raw = AudioRouteObject._hex_string_to_bytes(value)
        if raw is None:
            return None
        raw_values = list(raw)
    else:
        return None

    if raw_values is None or len(raw_values) != expected_length:
        return None
    return tuple(_coerce_byte(item) for item in raw_values)


@dataclass
class Firmware(AudioRouteObject):
    """Aggregate spanning I/O, physical loop, and misc route bytes."""

    type: str = "Firmware"

    bus_a_input: int = 1
    bus_b_input: int = 2
    bus_a_output: int | str = 1
    bus_b_output: int | str = 2
    output_base_pair: str = DEFAULT_OUTPUT_BASE_PAIR
    v1_bypass: bool = True
    # Deprecated constructor/read alias retained for pre-VL2 documents.
    v0_bypass: bool = True
    v1_l1_complement: bool = False
    v2_bypass: bool | None = None
    v2_output_bus: str = "A"
    virtual_route: tuple[int, int] | None = None
    physical_order: tuple[tuple[int, ...], tuple[int, ...]] | None = None

    bus_a_slots: list[int] = field(default_factory=list)
    bus_b_slots: list[int] = field(default_factory=list)
    preserve_existing_order: bool = False
    loop_bypass: dict[str, bool] = field(default_factory=dict)

    global_mute: bool = False
    bus_b_phase_invert: bool = False
    loop_6_bypass: bool = False
    loop_7_bypass: bool = False
    aux_relay_0: bool = False
    aux_relay_1: bool = False
    reserved_bits: int = 0

    ROUTE_FIELD = "route_firmware"
    NO_CHANGE_CODE = Loops.NO_CHANGE_CODE
    MAX_ROUTE_CODE = Loops.MAX_ROUTE_CODE

    def __post_init__(self) -> None:
        self.bus_a_input = _normalise_jack_select(self.bus_a_input, field_name="bus_a_input")
        self.bus_b_input = _normalise_jack_select(self.bus_b_input, field_name="bus_b_input")
        self.bus_a_output = _normalise_output_select(self.bus_a_output, field_name="bus_a_output")
        self.bus_b_output = _normalise_output_select(self.bus_b_output, field_name="bus_b_output")
        self.output_base_pair = _normalise_output_base_pair(self.output_base_pair)
        self.v1_bypass = _coerce_bool(self.v1_bypass, default=True)
        if self.v2_bypass is not None:
            self.v0_bypass = _coerce_bool(self.v2_bypass, default=True)
        else:
            self.v0_bypass = _coerce_bool(self.v0_bypass, default=True)
        self.v1_l1_complement = _coerce_bool(self.v1_l1_complement)
        self.v2_bypass = self.v0_bypass
        self.v2_output_bus = _normalise_bus_select(self.v2_output_bus)
        self.virtual_route = normalise_virtual_route(self.virtual_route)
        self.physical_order = normalise_physical_order(self.physical_order)

        self.bus_a_slots = _normalise_slot_list(self.bus_a_slots, field_name="bus_a_slots", capacity=5)
        self.bus_b_slots = _normalise_slot_list(self.bus_b_slots, field_name="bus_b_slots", capacity=3)
        if len(set(self.bus_a_slots + self.bus_b_slots)) != len(self.bus_a_slots) + len(self.bus_b_slots):
            raise ValueError("A loop ID may appear only once across Bus A and Bus B.")
        if len(self.bus_a_slots) + len(self.bus_b_slots) > 5:
            raise ValueError("ACP V1 route slots support at most five active loops.")
        self.preserve_existing_order = _coerce_bool(self.preserve_existing_order)
        self.loop_bypass = _normalise_bypass_map(self.loop_bypass)

        self.global_mute = _coerce_bool(self.global_mute)
        self.bus_b_phase_invert = _coerce_bool(self.bus_b_phase_invert)
        self.loop_6_bypass = _coerce_bool(self.loop_6_bypass)
        self.loop_7_bypass = _coerce_bool(self.loop_7_bypass)
        self.aux_relay_0 = _coerce_bool(self.aux_relay_0)
        self.aux_relay_1 = _coerce_bool(self.aux_relay_1)
        self.reserved_bits = _normalise_reserved_bits(self.reserved_bits)

        super().__post_init__()
        self.type = "Firmware"

    @property
    def route_iov(self) -> int:
        """Return the encoded ACP V1 `route_iov` byte."""
        raw_iov = IOV(
            bus_a_input=self.bus_a_input,
            bus_b_input=self.bus_b_input,
            bus_a_output=self.bus_a_output,
            bus_b_output=self.bus_b_output,
            output_base_pair=self.output_base_pair,
            v1_bypass=self.v1_bypass,
            v2_bypass=self.v2_bypass,
            v1_l1_complement=self.v1_l1_complement,
            v2_output_bus=self.v2_output_bus,
        ).route_iov
        if self.preserve_existing_order:
            return raw_iov
        route_slots = self.route_slots_or_none
        if route_slots is None:
            return raw_iov
        return normalise_full_route(
            raw_iov, route_slots, self.route_misc, virtual_route=self.virtual_route,
        ).route_iov

    @property
    def slot_string(self) -> str:
        """Return the canonical `AAAAABBB` arrangement string."""
        return _slot_string(self.bus_a_slots, self.bus_b_slots)

    @property
    def firmware_state_code(self) -> str:
        """Return the compact firmware state code with bypassed loops removed."""
        return _mapped_slot_string(self.bus_a_slots, self.bus_b_slots, self.loop_bypass)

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
    def route_slots_or_none(self) -> int | None:
        """Return route_slots when the physical state is table-representable."""
        try:
            return self.route_slots
        except ValueError:
            return None

    @property
    def route_misc(self) -> int:
        """Return the encoded ACP V1 `route_misc` byte."""
        if self.aux_relay_0 or self.aux_relay_1:
            raise ValueError("Artemis ACP V1 does not support auxiliary route-misc relay bits.")
        return (
            (LOOP_2_PHYSICAL_BYPASS_MASK if self.loop_2_physical_bypass else 0)
            | (LOOP_1_PHYSICAL_BYPASS_MASK if self.loop_1_physical_bypass else 0)
            | (LOOP_7_BYPASS_MASK if self.loop_7_bypass else 0)
            | (LOOP_6_BYPASS_MASK if self.loop_6_bypass else 0)
            | (0x02 if self.bus_b_phase_invert else 0)
            | (0x01 if self.global_mute else 0)
        )

    @property
    def loop_1_physical_bypass(self) -> bool:
        """Return whether the physical L1 member is bypassed at its anchor."""
        assigned = 1 in self.bus_a_slots or 1 in self.bus_b_slots
        return not assigned or self.loop_bypass.get("1", False)

    @property
    def loop_2_physical_bypass(self) -> bool:
        """Return whether the physical L2 member is bypassed at its anchor."""
        assigned = 2 in self.bus_a_slots or 2 in self.bus_b_slots
        return not assigned or self.loop_bypass.get("2", False)

    @property
    def route_bytes(self) -> tuple[int, int, int]:
        """Return the packed three-byte ACP route tuple."""
        # `preserve_existing_order` remains read-compatible for legacy documents,
        # but normal runtime application rejects its slot-zero sentinel.
        route_slots = self.route_slots_or_none
        if route_slots is None:
            raise ValueError(f"Unsupported loop arrangement for ACP V1: {self.firmware_state_code}.")
        slot_byte, misc_byte = encode_route_slot_fields(route_slots, self.route_misc)
        return (self.route_iov, slot_byte, misc_byte)

    @property
    def route_hex(self) -> str:
        """Return the compact three-byte hex string (`RRIIMM`)."""
        return "".join(f"{value:02X}" for value in self.route_bytes)

    @property
    def route_string(self) -> str:
        """Return the readable three-byte hex string (`RR II MM`)."""
        return " ".join(f"{value:02X}" for value in self.route_bytes)

    @property
    def route_firmware(self) -> int:
        """Return the combined 24-bit route integer (`route_iov<<16 | ...`)."""
        route_iov, route_slots, route_misc = self.route_bytes
        return (route_iov << 16) | (route_slots << 8) | route_misc

    @property
    def route_byte(self) -> int:
        """Compatibility alias for `AudioRouteObject` internals."""
        return self.route_firmware

    @property
    def arrangement_index(self) -> int | None:
        """Return the zero-based arrangement-table index, if explicit."""
        if self.preserve_existing_order:
            return None
        return self.route_slots - 1

    @property
    def aux_relays(self) -> tuple[bool, bool]:
        """Return aux relays in numeric order `(aux0, aux1)`."""
        return (bool(self.aux_relay_0), bool(self.aux_relay_1))

    def route_fragment(self) -> dict[str, Any]:
        """Build the complete persisted native route fragment."""
        route_slots = self.route_slots_or_none
        fragment: dict[str, Any] = {
            "kind": self.FRAGMENT_KIND,
            "component": self.ROUTE_FIELD,
            "state_code": self.firmware_state_code,
            "route_iov": self.route_iov,
            "route_misc": self.route_misc,
        }
        if self.virtual_route is not None:
            fragment["virtual_route"] = {"v1": self.virtual_route[0], "v2": self.virtual_route[1]}
        fragment.update(physical_order_fields(self.physical_order))
        if route_slots is None:
            fragment["route_bytes"] = []
            fragment["route_state_error"] = f"Unsupported loop arrangement for ACP V1: {self.firmware_state_code}."
        else:
            fragment["route_slots"] = route_slots
            fragment["route_bytes"] = list(self.route_bytes)
        return fragment

    def firmware_commands(self) -> list[dict[str, Any]]:
        """Return the complete native route fragment for apply paths."""
        return [self.route_fragment()]

    def _sync_firm_data(self) -> None:
        """Refresh `firm_data` to match the aggregate native route state."""
        self.firm_data = [self.route_fragment()]

    @classmethod
    def decode_route_iov(cls, value: Any) -> dict[str, Any]:
        """Decode one ACP V1 `route_iov` byte into I/O fields."""
        return IOV.decode_route_iov(value)

    @classmethod
    def decode_route_slots(cls, value: Any) -> dict[str, Any]:
        """Decode one logical ACP route-slot index into loop-slot fields."""
        return Loops.decode_route_slots(value)

    @classmethod
    def decode_route_misc(cls, value: Any) -> dict[str, Any]:
        """Decode one ACP V1 `route_misc` byte into misc fields."""
        route_misc = normalise_route_misc(value)
        return {
            "reserved_bits": 0,
            "aux_relay_1": False,
            "aux_relay_0": False,
            "loop_2_physical_bypass": bool(route_misc & LOOP_2_PHYSICAL_BYPASS_MASK),
            "loop_1_physical_bypass": bool(route_misc & LOOP_1_PHYSICAL_BYPASS_MASK),
            "loop_7_bypass": bool(route_misc & LOOP_7_BYPASS_MASK),
            "loop_6_bypass": bool(route_misc & LOOP_6_BYPASS_MASK),
            "bus_b_phase_invert": bool(route_misc & 0x02),
            "global_mute": bool(route_misc & 0x01),
        }

    @classmethod
    def decode_route_firmware(cls, value: Any) -> dict[str, Any]:
        """Decode one 24-bit combined route integer into route bytes/fields."""
        packed = _coerce_u24(value)
        route_iov = (packed >> 16) & 0xFF
        route_slot_byte = (packed >> 8) & 0xFF
        route_misc_byte = packed & 0xFF
        route_slots, route_misc = decode_route_slot_fields(route_slot_byte, route_misc_byte)

        payload: dict[str, Any] = {
            "route_iov": route_iov,
            "route_slots": route_slots,
            "route_misc": route_misc,
            "route_firmware": packed,
            "route_hex": f"{route_iov:02X}{route_slot_byte:02X}{route_misc_byte:02X}",
            "route_string": f"{route_iov:02X} {route_slot_byte:02X} {route_misc_byte:02X}",
        }
        payload.update(cls.decode_route_iov(route_iov))
        payload.update(cls.decode_route_slots(route_slots))
        payload.update(cls.decode_route_misc(route_misc))
        return payload

    @classmethod
    def _resolve_route_bytes(cls, payload: dict[str, Any]) -> dict[str, int]:
        """Extract route bytes from any supported source fields."""
        resolved: dict[str, int] = {}

        direct_route = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        for field_name in ("route_iov", "route_slots", "route_misc"):
            if field_name in direct_route and direct_route[field_name] is not None:
                resolved[field_name] = (
                    normalise_route_slots(direct_route[field_name], allow_no_change=True)
                    if field_name == "route_slots"
                    else _coerce_byte(direct_route[field_name])
                )

        for field_name in ("route_iov", "route_slots", "route_misc"):
            if field_name in payload and payload[field_name] is not None:
                resolved[field_name] = (
                    normalise_route_slots(payload[field_name], allow_no_change=True)
                    if field_name == "route_slots"
                    else _coerce_byte(payload[field_name])
                )

        for key_name in ("route_bytes", "firmware_bytes", "bytes", "route_hex", "hex"):
            if key_name not in payload:
                continue
            raw_bytes = _bytes_from_value(payload[key_name], expected_length=3)
            if raw_bytes is None:
                continue
            logical_slots, logical_misc = decode_route_slot_fields(raw_bytes[1], raw_bytes[2])
            resolved.setdefault("route_iov", raw_bytes[0])
            resolved.setdefault("route_slots", logical_slots)
            resolved.setdefault("route_misc", logical_misc)
            break

        if "route_firmware" in payload:
            decoded = cls.decode_route_firmware(payload["route_firmware"])
            resolved.setdefault("route_iov", decoded["route_iov"])
            resolved.setdefault("route_slots", decoded["route_slots"])
            resolved.setdefault("route_misc", decoded["route_misc"])

        return resolved

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "Firmware":
        """Build one Firmware route object from HoustonObject/legacy route payloads."""
        payload = source if isinstance(source, dict) else {}
        resolved_route = cls._resolve_route_bytes(payload)
        direct_route = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        virtual_route = payload.get("virtual_route", payload.get("virtualRoute"))
        if virtual_route is None:
            virtual_route = direct_route.get("virtual_route", direct_route.get("virtualRoute"))

        physical_order = payload.get("physical_order", payload.get("physicalOrder"))
        if physical_order is None:
            physical_order = direct_route.get("physical_order", direct_route.get("physicalOrder"))

        component_payload = deepcopy(payload)
        for field_name, value in resolved_route.items():
            component_payload.setdefault(field_name, value)

        iov = IOV.from_dict(component_payload)
        loops = Loops.from_dict(component_payload)
        misc = cls.decode_route_misc(component_payload.get("route_misc", 0))
        loop_bypass = dict(loops.loop_bypass)
        has_explicit_route_misc = "route_misc" in resolved_route

        def physical_bypass_value(loop_id: int) -> bool | None:
            names = (
                f"loop_{loop_id}_physical_bypass",
                f"loop{loop_id}_physical_bypass",
                f"l{loop_id}_physical_bypass",
            )
            for name in names:
                if name in component_payload:
                    return _coerce_bool(component_payload[name])
            if has_explicit_route_misc:
                return bool(misc[f"loop_{loop_id}_physical_bypass"])
            return None

        for loop_id in (1, 2):
            physical_bypass = physical_bypass_value(loop_id)
            if physical_bypass is not None:
                loop_bypass[str(loop_id)] = physical_bypass

        assigned_loop_ids = set(loops.bus_a_slots + loops.bus_b_slots)
        for loop_id in (1, 2):
            if loop_id not in assigned_loop_ids:
                loop_bypass[str(loop_id)] = True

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
            "route_firmware",
            "route_bytes",
            "route_hex",
            "route_string",
            "bytes",
            "hex",
            "route_iov",
            "route_slots",
            "route_misc",
            "slot_string",
            "bus_a_input",
            "a_input",
            "a_in",
            "a_input_select",
            "bus_b_input",
            "b_input",
            "b_in",
            "b_input_select",
            "bus_a_output",
            "a_output",
            "a_out",
            "a_output_select",
            "bus_b_output",
            "b_output",
            "b_out",
            "b_output_select",
            "output_base_pair",
            "base_output_pair",
            "iov_output_base_pair",
            "v1_bypass",
            "v0_bypass",
            "virtual0_bypass",
            "virtual_loop_0_bypass",
            "v1_l1_complement",
            "v1_l1_complementary",
            "v2_bypass",
            "v2_output_bus",
            "virtual_route",
            "physical_order",
            "physicalOrder",
            "virtualRoute",
            "v2_output",
            "v2_output_select",
            "loop_1_physical_bypass",
            "loop1_physical_bypass",
            "l1_physical_bypass",
            "loop_2_physical_bypass",
            "loop2_physical_bypass",
            "l2_physical_bypass",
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
            "global_mute",
            "mute",
            "bus_b_phase_invert",
            "phase_invert",
            "loop_6_bypass",
            "loop6_bypass",
            "l6_bypass",
            "loop_7_bypass",
            "loop7_bypass",
            "l7_bypass",
            "aux_relay_0",
            "aux_relay_1",
            "aux0",
            "aux1",
            "aux_relays",
            "reserved_bits",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        return cls(
            name=str(payload.get("name") or "Firmware"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "Firmware"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            route_defaults=payload.get("route_defaults", {}),
            extra=extra,
            bus_a_input=iov.bus_a_input,
            bus_b_input=iov.bus_b_input,
            bus_a_output=iov.bus_a_output,
            bus_b_output=iov.bus_b_output,
            output_base_pair=iov.output_base_pair,
            v1_bypass=iov.v1_bypass,
            v2_bypass=iov.v2_bypass,
            v1_l1_complement=iov.v1_l1_complement,
            v2_output_bus=iov.v2_output_bus,
            virtual_route=virtual_route,
            physical_order=physical_order,
            bus_a_slots=loops.bus_a_slots,
            bus_b_slots=loops.bus_b_slots,
            # Slot zero was a legacy "leave topology unchanged" sentinel. A
            # persisted Firmware object is now a complete desired state, so an
            # old sentinel is migrated to the explicit all-bypassed topology.
            preserve_existing_order=False,
            loop_bypass=loop_bypass,
            global_mute=component_payload.get("global_mute", component_payload.get("mute", misc["global_mute"])),
            bus_b_phase_invert=component_payload.get(
                "bus_b_phase_invert",
                component_payload.get("phase_invert", misc["bus_b_phase_invert"]),
            ),
            loop_6_bypass=component_payload.get(
                "loop_6_bypass",
                component_payload.get(
                    "loop6_bypass",
                    component_payload.get("l6_bypass", misc["loop_6_bypass"]),
                ),
            ),
            loop_7_bypass=component_payload.get(
                "loop_7_bypass",
                component_payload.get(
                    "loop7_bypass",
                    component_payload.get("l7_bypass", misc["loop_7_bypass"]),
                ),
            ),
            aux_relay_0=component_payload.get("aux_relay_0", component_payload.get("aux0", misc["aux_relay_0"])),
            aux_relay_1=component_payload.get("aux_relay_1", component_payload.get("aux1", misc["aux_relay_1"])),
            reserved_bits=component_payload.get("reserved_bits", misc["reserved_bits"]),
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise this combined native firmware route object."""
        self._sync_firm_data()
        route_slots = self.route_slots_or_none
        route_bytes = list(self.route_bytes) if route_slots is not None else []
        route_hex = "".join(f"{value:02X}" for value in route_bytes)
        route_string = " ".join(f"{value:02X}" for value in route_bytes)
        loop_bypass = dict(self.loop_bypass)
        loop_bypass["1"] = self.loop_1_physical_bypass
        loop_bypass["2"] = self.loop_2_physical_bypass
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
            "bus_a_input": self.bus_a_input,
            "bus_b_input": self.bus_b_input,
            "bus_a_output": self.bus_a_output,
            "bus_b_output": self.bus_b_output,
            "output_base_pair": self.output_base_pair,
            "v1_bypass": bool(self.route_iov & 0x08),
            "v2_bypass": bool(self.route_iov & 0x02),
            "state_code": self.firmware_state_code,
            "bus_a_slots": list(self.bus_a_slots),
            "bus_b_slots": list(self.bus_b_slots),
            "preserve_existing_order": self.preserve_existing_order,
            "loop_bypass": loop_bypass,
            "loop_1_physical_bypass": self.loop_1_physical_bypass,
            "loop_2_physical_bypass": self.loop_2_physical_bypass,
            "global_mute": self.global_mute,
            "bus_b_phase_invert": self.bus_b_phase_invert,
            "loop_6_bypass": self.loop_6_bypass,
            "loop_7_bypass": self.loop_7_bypass,
            "route_iov": self.route_iov,
            "route_slots": route_slots,
            "route_misc": self.route_misc,
            **({"virtual_route": {"v1": self.virtual_route[0], "v2": self.virtual_route[1]}}
               if self.virtual_route is not None else {}),
            **physical_order_fields(self.physical_order),
            "route_bytes": route_bytes,
            "route_hex": route_hex,
            "route_string": route_string,
            "route_firmware": self.route_firmware if route_slots is not None else None,
            "extra": deepcopy(self.extra),
        }

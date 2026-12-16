"""HoustonObject type for physical I/O and virtual-loop firmware commands."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from typing import Any

from ._route_common import AudioRouteObject, _clean_text, _coerce_bool
from .route_contract import normalise_route_iov

ROUTE_IOV_DEFAULT = 0x5A
ROUTE_IOV_OUTPUT_SELECT_MASK = 0x30
ROUTE_IOV_BASE_BUSA_BUSB = 0x10
ROUTE_IOV_BASE_BUSB_BUSA = 0x20
VALID_ROUTE_IOV_BASES = {ROUTE_IOV_BASE_BUSA_BUSB, ROUTE_IOV_BASE_BUSB_BUSA}
DEFAULT_OUTPUT_BASE_PAIR = "BUSA/BUSB"
SWAPPED_OUTPUT_BASE_PAIR = "BUSB/BUSA"


def _normalise_jack_select(value: Any, *, field_name: str) -> int:
    """Normalise one physical input/output selector to jack 1 or 2."""
    if isinstance(value, str):
        text = _clean_text(value).lower()
        if text in {"1", "input1", "input_1", "output1", "output_1", "jack1", "jack_1"}:
            return 1
        if text in {"2", "input2", "input_2", "output2", "output_2", "jack2", "jack_2"}:
            return 2

    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be 1 or 2.") from exc

    if parsed not in {1, 2}:
        raise ValueError(f"{field_name} must be 1 or 2.")
    return parsed


def _normalise_bus_select(value: Any) -> str:
    """Normalise one Bus A/B selector token."""
    if isinstance(value, str):
        text = _clean_text(value).lower().replace(" ", "").replace("_", "")
        if text in {"a", "busa", "outa"}:
            return "A"
        if text in {"b", "busb", "outb"}:
            return "B"
        if text in {"0", "false"}:
            return "A"
        if text in {"1", "true"}:
            return "B"
        if text == "2":
            return "B"

    if isinstance(value, bool):
        return "B" if value else "A"

    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("v2_output_bus must resolve to Bus A or Bus B.") from exc

    if parsed == 0:
        return "A"
    if parsed == 1:
        return "B"
    if parsed == 2:
        return "B"
    raise ValueError("v2_output_bus must resolve to Bus A or Bus B.")


def _normalise_output_select(value: Any, *, field_name: str) -> int | str:
    """Normalise one output selector to jack 1, jack 2, or both outputs."""
    if isinstance(value, str):
        text = _clean_text(value).lower().replace(" ", "").replace("_", "")
        if text in {"mix", "both", "all", "1+2", "a+b", "ab"}:
            return "MIX"
    return _normalise_jack_select(value, field_name=field_name)


def _normalise_output_base_pair(value: Any, *, default: str = DEFAULT_OUTPUT_BASE_PAIR) -> str:
    """Normalise the IOV base output pair used when both outputs are MIX."""
    if isinstance(value, str):
        text = _clean_text(value).upper().replace(" ", "")
        if text in {"BUSA/BUSB", "A/B", "AB", "1/2"}:
            return DEFAULT_OUTPUT_BASE_PAIR
        if text in {"BUSB/BUSA", "B/A", "BA", "2/1"}:
            return SWAPPED_OUTPUT_BASE_PAIR
    return default


def _output_selection(value: int | str) -> tuple[int, ...]:
    if isinstance(value, str) and _clean_text(value).upper() == "MIX":
        return (1, 2)
    return (_normalise_jack_select(value, field_name="output"),)


def output_sources_from_bus_routing(bus_a_output: int | str, bus_b_output: int | str) -> tuple[str, str]:
    """Resolve bus output selectors into firmware physical left/right sources."""
    selected: dict[int, list[str]] = {1: [], 2: []}
    for bus, output in (("A", bus_a_output), ("B", bus_b_output)):
        for output_id in _output_selection(output):
            selected[output_id].append(bus)

    def source_for(output_id: int) -> str | None:
        buses = set(selected[output_id])
        if buses == {"A"}:
            return "BUSA"
        if buses == {"B"}:
            return "BUSB"
        if buses == {"A", "B"}:
            return "MIX"
        return None

    left = source_for(1)
    right = source_for(2)
    if left is None and right is None:
        return "BUSA", "BUSB"
    if left is None:
        left = "BUSB" if right == "BUSA" else "BUSA" if right == "BUSB" else "MIX"
    if right is None:
        right = "BUSB" if left == "BUSA" else "BUSA" if left == "BUSB" else "MIX"
    return left, right


def route_iov_output_bits(left: str, right: str, output_base_pair: str = DEFAULT_OUTPUT_BASE_PAIR) -> int:
    if left == "MIX" and right == "MIX":
        base = ROUTE_IOV_BASE_BUSB_BUSA if output_base_pair == SWAPPED_OUTPUT_BASE_PAIR else ROUTE_IOV_BASE_BUSA_BUSB
    elif left == "MIX":
        if right == "BUSA":
            base = ROUTE_IOV_BASE_BUSB_BUSA
        elif right == "BUSB":
            base = ROUTE_IOV_BASE_BUSA_BUSB
        else:
            raise ValueError("right output must be BUSA, BUSB, or MIX.")
    elif right == "MIX":
        if left == "BUSA":
            base = ROUTE_IOV_BASE_BUSA_BUSB
        elif left == "BUSB":
            base = ROUTE_IOV_BASE_BUSB_BUSA
        else:
            raise ValueError("left output must be BUSA, BUSB, or MIX.")
    elif (left, right) == ("BUSA", "BUSB"):
        base = ROUTE_IOV_BASE_BUSA_BUSB
    elif (left, right) == ("BUSB", "BUSA"):
        base = ROUTE_IOV_BASE_BUSB_BUSA
    else:
        raise ValueError("outputs cannot route the same physical bus to both jacks.")
    return base | (0x04 if left == "MIX" else 0) | (0x01 if right == "MIX" else 0)


def _bus_outputs_from_sources(left: str, right: str) -> tuple[int | str, int | str]:
    selected: dict[str, list[int]] = {"A": [], "B": []}
    for output_id, source in ((1, left), (2, right)):
        if source == "BUSA":
            selected["A"].append(output_id)
        elif source == "BUSB":
            selected["B"].append(output_id)
        elif source == "MIX":
            selected["A"].append(output_id)
            selected["B"].append(output_id)

    def output_for(bus: str, fallback: int) -> int | str:
        outputs = sorted(set(selected[bus]))
        if outputs == [1, 2]:
            return "MIX"
        if outputs:
            return outputs[0]
        return fallback

    return output_for("A", 1), output_for("B", 2)


def _output_sources_from_route_iov(route_iov: int) -> tuple[str, str]:
    base = route_iov & ROUTE_IOV_OUTPUT_SELECT_MASK
    if base == ROUTE_IOV_BASE_BUSA_BUSB:
        left, right = "BUSA", "BUSB"
    elif base == ROUTE_IOV_BASE_BUSB_BUSA:
        left, right = "BUSB", "BUSA"
    else:
        raise ValueError("route_iov output bits must select BUSA/BUSB or BUSB/BUSA.")
    if route_iov & 0x04:
        left = "MIX"
    if route_iov & 0x01:
        right = "MIX"
    return left, right


def _output_base_pair_from_route_iov(route_iov: int) -> str:
    base = route_iov & ROUTE_IOV_OUTPUT_SELECT_MASK
    if base == ROUTE_IOV_BASE_BUSA_BUSB:
        return DEFAULT_OUTPUT_BASE_PAIR
    if base == ROUTE_IOV_BASE_BUSB_BUSA:
        return SWAPPED_OUTPUT_BASE_PAIR
    raise ValueError("route_iov output bits must select BUSA/BUSB or BUSB/BUSA.")


@dataclass
class IOV(AudioRouteObject):
    """Physical I/O and virtual-loop command component."""

    type: str = "IOV"
    bus_a_input: int = 1
    bus_b_input: int = 2
    bus_a_output: int | str = 1
    bus_b_output: int | str = 2
    output_base_pair: str = DEFAULT_OUTPUT_BASE_PAIR
    v1_bypass: bool = True
    # `v0_bypass` remains a constructor/read alias for documents written before
    # the second virtual loop was named VL2. New serialisation uses v2_bypass.
    v0_bypass: bool = True
    v1_l1_complement: bool = False
    v2_bypass: bool | None = None
    v2_output_bus: str = "A"

    ROUTE_FIELD = "route_iov"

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
        super().__post_init__()
        self.type = "IOV"

    @property
    def route_iov(self) -> int:
        """Return the encoded ACP V1 `route_iov` byte."""
        value = 0
        if self.bus_a_input == 2:
            value |= 0x80
        if self.bus_b_input == 2:
            value |= 0x40
        left, right = output_sources_from_bus_routing(self.bus_a_output, self.bus_b_output)
        value |= route_iov_output_bits(left, right, self.output_base_pair)
        if self.v1_bypass:
            value |= 0x08
        if self.v2_bypass:
            value |= 0x02
        return normalise_route_iov(value)

    @property
    def route_byte(self) -> int:
        return self.route_iov

    def firmware_commands(self) -> list[dict[str, Any]]:
        """Return the native route fragment that restores this I/O state."""
        return [self.route_fragment()]

    def _sync_firm_data(self) -> None:
        """Refresh `firm_data` to match the native route fragment state."""
        self.firm_data = [self.route_fragment()]

    @classmethod
    def decode_route_iov(cls, value: Any) -> dict[str, Any]:
        """Decode one ACP V1 `route_iov` byte into object fields."""
        route_iov = normalise_route_iov(value)
        left, right = _output_sources_from_route_iov(route_iov)
        bus_a_output, bus_b_output = _bus_outputs_from_sources(left, right)
        output_base_pair = _output_base_pair_from_route_iov(route_iov)
        return {
            "bus_a_input": 2 if route_iov & 0x80 else 1,
            "bus_b_input": 2 if route_iov & 0x40 else 1,
            "bus_a_output": bus_a_output,
            "bus_b_output": bus_b_output,
            "output_base_pair": output_base_pair,
            "v1_bypass": bool(route_iov & 0x08),
            "v2_bypass": bool(route_iov & 0x02),
        }

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "IOV":
        """Build one IOV object from HoustonObject or route-byte payload data."""
        payload = source if isinstance(source, dict) else {}
        route_iov_value: Any | None = payload.get("route_iov")
        if route_iov_value is None:
            route_bytes = payload.get("route_bytes")
            if isinstance(route_bytes, (bytes, bytearray, memoryview)):
                route_bytes = list(bytes(route_bytes))
            if isinstance(route_bytes, tuple):
                route_bytes = list(route_bytes)
            if isinstance(route_bytes, list):
                if len(route_bytes) >= 3:
                    route_iov_value = route_bytes[0]
                elif len(route_bytes) >= 1:
                    route_iov_value = route_bytes[0]
        decoded = cls.decode_route_iov(route_iov_value) if route_iov_value is not None else {}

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
            "route_iov",
            "route_bytes",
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
            "v2_output",
            "v2_output_select",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        return cls(
            name=str(payload.get("name") or "IOV"),
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "IOV"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            route_defaults=payload.get("route_defaults", {}),
            extra=extra,
            bus_a_input=pick("bus_a_input", "a_input", "a_in", "a_input_select", default=decoded.get("bus_a_input", 1)),
            bus_b_input=pick("bus_b_input", "b_input", "b_in", "b_input_select", default=decoded.get("bus_b_input", 2)),
            bus_a_output=pick("bus_a_output", "a_output", "a_out", "a_output_select", default=decoded.get("bus_a_output", 1)),
            bus_b_output=pick("bus_b_output", "b_output", "b_out", "b_output_select", default=decoded.get("bus_b_output", 2)),
            output_base_pair=pick(
                "output_base_pair",
                "base_output_pair",
                "iov_output_base_pair",
                default=decoded.get("output_base_pair", DEFAULT_OUTPUT_BASE_PAIR),
            ),
            v1_bypass=pick("v1_bypass", default=decoded.get("v1_bypass", True)),
            v2_bypass=pick(
                "v2_bypass",
                "v0_bypass",
                "virtual0_bypass",
                "virtual_loop_0_bypass",
                default=decoded.get("v2_bypass", True),
            ),
            v1_l1_complement=pick(
                "v1_l1_complement",
                "v1_l1_complementary",
                default=decoded.get("v1_l1_complement", False),
            ),
            v2_output_bus=pick(
                "v2_output_bus",
                "v2_output",
                "v2_output_select",
                default=decoded.get("v2_output_bus", "A"),
            ),
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise this object as a HoustonObject document."""
        self._sync_firm_data()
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
            "v1_bypass": self.v1_bypass,
            "v2_bypass": self.v2_bypass,
            "route_iov": self.route_iov,
            "route_bytes": [self.route_iov],
            "extra": deepcopy(self.extra),
        }

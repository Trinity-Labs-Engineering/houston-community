"""Canonical Artemis ACP V1 route contract helpers.

The firmware owns the relay mapping.  Houston vendors its generated IOV table
and validates every normal runtime route against it before transmitting.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
from functools import lru_cache
from pathlib import Path
from typing import Any

SAFE_ROUTE_IOV = 0x5A
SAFE_ROUTE_SLOTS = 0x01
LOOP_1_PHYSICAL_BYPASS_MASK = 0x40
LOOP_2_PHYSICAL_BYPASS_MASK = 0x80
SAFE_ROUTE_MISC = LOOP_1_PHYSICAL_BYPASS_MASK | LOOP_2_PHYSICAL_BYPASS_MASK
MAX_ROUTE_SLOTS = 647
LOOP_6_BYPASS_MASK = 0x10
LOOP_7_BYPASS_MASK = 0x20
SUPPORTED_ROUTE_MISC_MASK = (
    0x03
    | LOOP_6_BYPASS_MASK
    | LOOP_7_BYPASS_MASK
    | LOOP_1_PHYSICAL_BYPASS_MASK
    | LOOP_2_PHYSICAL_BYPASS_MASK
)
ROUTE_SLOT_BANK_MASK = 0x0C
FIRMWARE_STATE_CODES_DIRS = ("DOCS/state_codes", "state_codes")


@dataclass(frozen=True)
class CanonicalRoute:
    """One complete, deterministic Artemis audio-route request."""

    route_iov: int
    route_slots: int
    route_misc: int
    virtual_route: tuple[int, int] | None = None
    v1_normalized: bool = False
    v2_normalized: bool = False
    l1_physical_normalized: bool = False
    l2_physical_normalized: bool = False
    physical_order: tuple[tuple[int, ...], tuple[int, ...]] | None = None

    @property
    def identity(self) -> tuple:
        return self.route_iov, self.route_slots, self.route_misc, self.virtual_route, self.physical_order

    @property
    def wire_bytes(self) -> tuple[int, int, int]:
        slot_byte, misc_byte = encode_route_slot_fields(self.route_slots, self.route_misc)
        physical_iov = self.route_iov | (0x0A if self.virtual_route is not None else 0)
        return physical_iov, slot_byte, misc_byte

    def as_dict(self, *, camel_case: bool = False) -> dict[str, Any]:
        if camel_case:
            return {
                "routeIov": self.route_iov,
                "routeSlots": self.route_slots,
                "routeMisc": self.route_misc,
                **({"virtualRoute": {"v1": self.virtual_route[0], "v2": self.virtual_route[1]}} if self.virtual_route is not None else {}),
                **physical_order_fields(self.physical_order, camel_case=True),
                "v1Normalized": self.v1_normalized,
                "v2Normalized": self.v2_normalized,
                "l1PhysicalNormalized": self.l1_physical_normalized,
                "l2PhysicalNormalized": self.l2_physical_normalized,
            }
        return {
            "route_iov": self.route_iov,
            "route_slots": self.route_slots,
            "route_misc": self.route_misc,
            **({"virtual_route": {"v1": self.virtual_route[0], "v2": self.virtual_route[1]}} if self.virtual_route is not None else {}),
            **physical_order_fields(self.physical_order),
            "v1_normalized": self.v1_normalized,
            "v2_normalized": self.v2_normalized,
            "l1_physical_normalized": self.l1_physical_normalized,
            "l2_physical_normalized": self.l2_physical_normalized,
        }


def _coerce_byte(value: Any, *, field_name: str) -> int:
    try:
        parsed = int(value, 0) if isinstance(value, str) else int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be an integer byte.") from exc
    if not 0 <= parsed <= 0xFF:
        raise ValueError(f"{field_name} must be in the range 0..255.")
    return parsed


def _coerce_route_slot(value: Any) -> int:
    try:
        parsed = int(value, 0) if isinstance(value, str) else int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("route_slots must be an integer.") from exc
    if not 0 <= parsed <= MAX_ROUTE_SLOTS:
        raise ValueError(f"route_slots must be in the range 0..{MAX_ROUTE_SLOTS}.")
    return parsed


@lru_cache(maxsize=1)
def iov_contract_states() -> dict[int, dict[str, Any]]:
    """Return the firmware-generated descriptors indexed by IOV byte."""
    mapping_path = Path(__file__).resolve().parent / "lib" / "fw_states" / "iov_code_mapping.json"
    with open(mapping_path, "r", encoding="utf-8") as stream:
        document = json.load(stream)
    if document.get("schema_version") not in {1, 2} or not isinstance(document.get("states"), list):
        raise ValueError(f"Invalid Artemis IOV mapping: {mapping_path}")

    states: dict[int, dict[str, Any]] = {}
    for state in document["states"]:
        if not isinstance(state, dict):
            raise ValueError("Artemis IOV mapping states must be objects.")
        try:
            value = int(str(state["iov"]), 0)
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"Invalid Artemis IOV descriptor: {state!r}") from exc
        if value in states:
            raise ValueError(f"Duplicate Artemis IOV descriptor: 0x{value:02X}")
        states[value] = state

    if len(states) != 128:
        raise ValueError(f"Artemis IOV mapping must contain 128 states, got {len(states)}.")
    return states


@lru_cache(maxsize=1)
def route_slot_code_map() -> dict[int, str]:
    """Load the vendored 1-indexed firmware route-topology table.

    This intentionally does not import HoustonObject helpers: the contract is
    also loaded by the native runtime bridge during model middleware import.
    """
    mapping_path = Path(__file__).resolve().parent / "lib" / "fw_states" / "mapping.json"
    with open(mapping_path, "r", encoding="utf-8") as stream:
        raw_mapping = json.load(stream)
    if not isinstance(raw_mapping, dict):
        raise ValueError(f"Invalid firmware route-slot mapping: {mapping_path}")
    mapping: dict[int, str] = {}
    for raw_index, slot_string in raw_mapping.items():
        try:
            code = int(str(raw_index), 2) + 1
        except ValueError as exc:
            raise ValueError(f"Invalid firmware route-slot key: {raw_index!r}") from exc
        value = str(slot_string).strip()
        if len(value) != 8 or any(character not in "012345" for character in value):
            raise ValueError(f"Invalid firmware route-slot value: {slot_string!r}")
        mapping[code] = value
    if set(mapping) != set(range(1, MAX_ROUTE_SLOTS + 1)):
        raise ValueError(f"Firmware route-slot mapping must contain codes 1..{MAX_ROUTE_SLOTS}.")
    return mapping


def normalise_route_iov(value: Any) -> int:
    route_iov = _coerce_byte(value, field_name="route_iov")
    if route_iov not in iov_contract_states():
        raise ValueError("route_iov must be one of the firmware-generated valid IOV bytes.")
    return route_iov


def normalise_route_slots(value: Any, *, allow_no_change: bool = False) -> int:
    route_slots = _coerce_route_slot(value)
    if route_slots == 0 and allow_no_change:
        return route_slots
    if not 1 <= route_slots <= MAX_ROUTE_SLOTS:
        raise ValueError(
            f"route_slots must be a concrete firmware topology code in the range 1..{MAX_ROUTE_SLOTS}."
        )
    if route_slots not in route_slot_code_map():
        raise ValueError("route_slots is not present in Houston's firmware route-slot mapping.")
    return route_slots


def normalise_route_misc(value: Any) -> int:
    route_misc = _coerce_byte(value, field_name="route_misc")
    if route_misc & ~SUPPORTED_ROUTE_MISC_MASK:
        raise ValueError(
            "route_misc may only use global mute and Bus B phase bits, plus L6/L7 and "
            "physical L1/L2 bypass bits (mask 0xF3)."
        )
    return route_misc


def encode_route_slot_fields(route_slots: Any, route_misc: Any) -> tuple[int, int]:
    """Pack one logical route index into the route slot and misc wire bytes."""
    resolved_slots = normalise_route_slots(route_slots, allow_no_change=True)
    resolved_misc = normalise_route_misc(route_misc)
    return resolved_slots & 0xFF, resolved_misc | ((resolved_slots >> 8) << 2)


def decode_route_slot_fields(route_slots: Any, route_misc: Any) -> tuple[int, int]:
    """Decode wire bytes into a logical route index and control-only misc value."""
    slot_byte = _coerce_byte(route_slots, field_name="route_slots wire byte")
    misc_byte = _coerce_byte(route_misc, field_name="route_misc wire byte")
    logical_slots = slot_byte | ((misc_byte & ROUTE_SLOT_BANK_MASK) << 6)
    logical_misc = misc_byte & SUPPORTED_ROUTE_MISC_MASK
    return normalise_route_slots(logical_slots, allow_no_change=True), logical_misc


def route_slot_contains_loop(route_slots: int, loop_id: int) -> bool:
    """Return whether the concrete firmware topology assigns one movable loop anchor."""
    if loop_id not in range(1, 6):
        raise ValueError("loop_id must be in the range 1..5.")
    slot_string = route_slot_code_map()[normalise_route_slots(route_slots)]
    return str(loop_id) in slot_string


def route_slot_contains_l1(route_slots: int) -> bool:
    """Return whether the concrete firmware topology assigns the L1/VL1 anchor."""
    return route_slot_contains_loop(route_slots, 1)


def route_slot_contains_l2(route_slots: int) -> bool:
    """Return whether the concrete firmware topology assigns the L2/VL2 anchor."""
    return route_slot_contains_loop(route_slots, 2)



def normalise_virtual_route(value: Any) -> tuple[int, int] | None:
    """Validate configured independent V1/V2 insertion sites; None is legacy."""
    if value is None:
        return None
    if isinstance(value, dict) and set(value) >= {"v1", "v2"}:
        values = (value["v1"], value["v2"])
    elif isinstance(value, (tuple, list)) and len(value) == 2:
        values = value
    else:
        raise ValueError("virtualRoute must contain both v1 and v2 positions.")
    positions = []
    for position in values:
        if isinstance(position, bool) or not isinstance(position, int) or not 0 <= position <= 6:
            raise ValueError("Virtual route positions must be integers 0..6 (Off, A Pre/Mid/Post, B Pre/Mid/Post).")
        positions.append(position)
    return positions[0], positions[1]

def normalise_physical_order(value: Any) -> tuple[tuple[int, ...], tuple[int, ...]] | None:
    """Validate full permutations separately from physical-loop enable state."""
    if value is None:
        return None
    if isinstance(value, dict):
        value = (value.get("A"), value.get("B"))
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        raise ValueError("physicalOrder must contain both A and B permutations.")
    result = []
    for order, count in zip(value, (5, 3)):
        if (not isinstance(order, (list, tuple)) or len(order) != count
                or any(type(item) is not int for item in order)
                or set(order) != set(range(1, count + 1))):
            raise ValueError(f"physicalOrder requires a permutation of 1..{count}.")
        result.append(tuple(order))
    return result[0], result[1]


def physical_order_from_slots(bus_a: Any, bus_b: Any) -> tuple[tuple[int, ...], tuple[int, ...]]:
    """Fill empty positions with unused, bypassed loop identities."""
    result = []
    for slots, count in ((bus_a, 5), (bus_b, 3)):
        slots = list(slots)
        if len(slots) > count:
            raise ValueError("Too many physical positions.")
        slots += [0] * (count - len(slots))
        assigned = [item for item in slots if item not in (None, 0)]
        if (any(type(item) is not int or not 1 <= item <= count for item in assigned)
                or len(set(assigned)) != len(assigned)):
            raise ValueError("Invalid physical slot identities.")
        unused = iter(item for item in range(1, count + 1) if item not in assigned)
        result.append(tuple(item if item else next(unused) for item in slots))
    return result[0], result[1]


def physical_order_fields(value: Any, *, camel_case: bool = False) -> dict[str, Any]:
    order = normalise_physical_order(value)
    return {} if order is None else {
        "physicalOrder" if camel_case else "physical_order": {"A": list(order[0]), "B": list(order[1])},
    }


def normalise_full_route(
    route_iov: Any,
    route_slots: Any,
    route_misc: Any,
    *,
    virtual_route: Any = None,
    physical_order: Any = None,
    normalise_v1: bool = True,
    normalise_v2: bool = True,
    normalise_physical_pairs: bool = True,
) -> CanonicalRoute:
    """Validate a route and bypass absent physical or virtual insertion sites.

    Assigned L1/L2 digits are stable topology anchors and may remain present
    while both their physical and virtual components are bypassed.  An absent
    anchor, however, cannot route either component, so both corresponding
    controls are canonicalised to bypass. Independent virtual positions replace
    that pairing rule: only an OFF insertion site forces its virtual bypass.
    """
    resolved_iov = normalise_route_iov(route_iov)
    resolved_slots = normalise_route_slots(route_slots)
    resolved_misc = normalise_route_misc(route_misc)
    resolved_virtual = normalise_virtual_route(virtual_route)
    resolved_order = normalise_physical_order(physical_order)
    if resolved_order is not None:
        if resolved_virtual is None:
            raise ValueError("Independent physical order requires a Rev-E virtual route.")
        code = route_slot_code_map()[resolved_slots]
        default_order = physical_order_from_slots(
            [int(c) for c in code[:5] if c != "0"],
            [int(c) for c in code[5:] if c != "0"],
        )
        if resolved_order == default_order:
            resolved_order = None
    v1_normalized = False
    v2_normalized = False
    l1_physical_normalized = False
    l2_physical_normalized = False

    if not route_slot_contains_l1(resolved_slots):
        if resolved_virtual is None and normalise_v1 and not (resolved_iov & 0x08):
            resolved_iov |= 0x08
            v1_normalized = True
        if normalise_physical_pairs and not (resolved_misc & LOOP_1_PHYSICAL_BYPASS_MASK):
            resolved_misc |= LOOP_1_PHYSICAL_BYPASS_MASK
            l1_physical_normalized = True

    if not route_slot_contains_l2(resolved_slots):
        if resolved_virtual is None and normalise_v2 and not (resolved_iov & 0x02):
            resolved_iov |= 0x02
            v2_normalized = True
        if normalise_physical_pairs and not (resolved_misc & LOOP_2_PHYSICAL_BYPASS_MASK):
            resolved_misc |= LOOP_2_PHYSICAL_BYPASS_MASK
            l2_physical_normalized = True

    if resolved_virtual is not None:
        if resolved_virtual[0] == 0:
            resolved_iov |= 0x08
        if resolved_virtual[1] == 0:
            resolved_iov |= 0x02

    return CanonicalRoute(
        resolved_iov,
        resolved_slots,
        resolved_misc,
        virtual_route=resolved_virtual,
        physical_order=resolved_order,
        v1_normalized=v1_normalized,
        v2_normalized=v2_normalized,
        l1_physical_normalized=l1_physical_normalized,
        l2_physical_normalized=l2_physical_normalized,
    )


def safe_route() -> CanonicalRoute:
    return normalise_full_route(SAFE_ROUTE_IOV, SAFE_ROUTE_SLOTS, SAFE_ROUTE_MISC)


def _firmware_contract_path(root: Path, filename: str) -> Path:
    candidates = tuple(root / directory / filename for directory in FIRMWARE_STATE_CODES_DIRS)
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return candidates[0]


def compare_firmware_contract(firmware_root: str | Path) -> dict[str, Any]:
    """Compare the vendored IOV and slot tables with a firmware checkout."""
    root = Path(firmware_root).expanduser().resolve()
    external_iov = _firmware_contract_path(root, "iov_code_mapping.json")
    external_slots = _firmware_contract_path(root, "8bit_code_mapping.json")
    vendored_root = Path(__file__).resolve().parent / "lib" / "fw_states"
    vendored_iov = vendored_root / "iov_code_mapping.json"
    vendored_slots = vendored_root / "mapping.json"
    missing = [str(path) for path in (external_iov, external_slots) if not path.exists()]
    if missing:
        raise FileNotFoundError("Firmware contract files not found: " + ", ".join(missing))

    def load(path: Path) -> Any:
        with open(path, "r", encoding="utf-8") as stream:
            return json.load(stream)

    external_iov_document = load(external_iov)
    external_slots_document = load(external_slots)
    matches_iov = external_iov_document == load(vendored_iov)
    matches_slots = external_slots_document == load(vendored_slots)
    return {
        "firmwareRoot": str(root),
        "iovMatches": matches_iov,
        "slotMapMatches": matches_slots,
        "valid": matches_iov and matches_slots,
        "iovStateCount": len(external_iov_document.get("states", [])),
        "slotStateCount": len(external_slots_document),
    }

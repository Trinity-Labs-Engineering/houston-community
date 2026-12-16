"""Shared helpers for ACP V1 audio-route HoustonObject models."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from functools import lru_cache
import json
from pathlib import Path
from typing import Any, ClassVar, Iterable

from .lib.pytarix.models.nasa import HoustonObject
from .route_contract import decode_route_slot_fields, encode_route_slot_fields, normalise_route_slots


AUDIO_ROUTE_FIELDS = ("route_iov", "route_slots", "route_misc")


def _clean_text(value: Any) -> str:
    """Normalise one string-like value."""
    return str(value or "").strip()


def _coerce_bool(value: Any, *, default: bool = False) -> bool:
    """Coerce one loose value into a bool."""
    if value is None:
        return bool(default)
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)

    text = _clean_text(value).lower()
    if not text:
        return bool(default)
    if text in {"1", "true", "yes", "y", "on", "enabled", "enable"}:
        return True
    if text in {"0", "false", "no", "n", "off", "disabled", "disable"}:
        return False
    return bool(default)


def _coerce_byte(value: Any) -> int:
    """Coerce one value into an unsigned byte."""
    return HoustonObject._coerce_byte(value)


@lru_cache(maxsize=1)
def route_slot_code_map() -> dict[int, str]:
    """Load the 1-indexed ACP V1 route-slots arrangement table."""
    mapping_path = Path(__file__).resolve().parent / "lib" / "fw_states" / "mapping.json"
    with open(mapping_path, "r", encoding="utf-8") as stream:
        raw_mapping = json.load(stream)

    if not isinstance(raw_mapping, dict):
        raise ValueError(f"Invalid route-slot mapping payload: {mapping_path}")

    mapping: dict[int, str] = {}
    for raw_index, slot_string in raw_mapping.items():
        try:
            table_index = int(str(raw_index), 2)
        except ValueError as exc:
            raise ValueError(f"Invalid route-slot table key: {raw_index!r}") from exc

        slot_text = _clean_text(slot_string)
        if len(slot_text) != 8 or any(char not in "012345" for char in slot_text):
            raise ValueError(f"Invalid route-slot table value: {slot_string!r}")
        mapping[table_index + 1] = slot_text
    return mapping


@lru_cache(maxsize=1)
def route_slot_inverse_map() -> dict[str, int]:
    """Return the inverse of the ACP V1 route-slots arrangement table."""
    inverse: dict[str, int] = {}
    for code, slot_string in route_slot_code_map().items():
        inverse[slot_string] = code
    return inverse


@dataclass
class AudioRouteObject(HoustonObject):
    """Shared HoustonObject behaviour for ACP V1 audio-route components."""

    route_defaults: dict[str, int] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)

    ROUTE_FIELD: ClassVar[str] = ""
    FRAGMENT_KIND: ClassVar[str] = "acp_audio_route_fragment"
    AUDIO_ROUTE_SET_OPCODE: ClassVar[int] = 0x10
    COORDINATOR_DEST_ID: ClassVar[int] = 0x01
    BROADCAST_DEST_ID: ClassVar[int] = 0xFF

    def __post_init__(self) -> None:
        super().__post_init__()
        self.route_defaults = self._normalise_route_defaults(self.route_defaults)
        self.extra = deepcopy(self.extra) if isinstance(self.extra, dict) else {}
        self._sync_firm_data()

    @property
    def route_byte(self) -> int:
        """Return this component's encoded ACP route byte."""
        raise NotImplementedError

    @classmethod
    def _normalise_route_defaults(cls, source: Any) -> dict[str, int]:
        """Normalise one optional route-default mapping."""
        if not isinstance(source, dict):
            return {}

        defaults: dict[str, int] = {}
        for field_name in AUDIO_ROUTE_FIELDS:
            if field_name not in source:
                continue
            defaults[field_name] = _coerce_byte(source[field_name])
        return defaults

    def route_fragment(self) -> dict[str, Any]:
        """Build the persisted fragment owned by this component."""
        if not self.ROUTE_FIELD:
            raise ValueError("AudioRouteObject subclasses must define ROUTE_FIELD.")
        return {
            "kind": self.FRAGMENT_KIND,
            "component": self.ROUTE_FIELD,
            "route_bytes": [self.route_byte],
        }

    def _sync_firm_data(self) -> None:
        """Refresh `firm_data` to match the current component state."""
        self.firm_data = [self.route_fragment()]

    @classmethod
    def _collect_route_payloads(
        cls,
        source: Any,
        *,
        origin: str = "source",
    ) -> list[tuple[str, dict[str, int]]]:
        """Extract route-byte fragments from nested payload shapes."""
        payloads: list[tuple[str, dict[str, int]]] = []
        if source is None:
            return payloads

        if isinstance(source, AudioRouteObject):
            payloads.append((origin, {source.ROUTE_FIELD: source.route_byte}))
            return payloads

        if isinstance(source, dict):
            if {"cmd", "dest_id", "seq"}.issubset(source) and isinstance(source.get("data"), dict):
                payloads.extend(
                    cls._collect_route_payloads(
                        source["data"],
                        origin=f"{origin}.data",
                    )
                )

            route_values: dict[str, int] = {}
            for field_name in AUDIO_ROUTE_FIELDS:
                if field_name not in source or source[field_name] is None:
                    continue
                route_values[field_name] = (
                    normalise_route_slots(source[field_name], allow_no_change=True)
                    if field_name == "route_slots"
                    else _coerce_byte(source[field_name])
                )
            if route_values:
                payloads.append((origin, route_values))

            route_bytes = source.get("route_bytes")
            if isinstance(route_bytes, (bytes, bytearray, memoryview)):
                route_bytes = list(bytes(route_bytes))
            if isinstance(route_bytes, tuple):
                route_bytes = list(route_bytes)
            if isinstance(route_bytes, list):
                coerced_bytes = [_coerce_byte(value) for value in route_bytes]
                component = _clean_text(source.get("component")).lower()
                mapped: dict[str, int] = {}
                if len(coerced_bytes) >= 3 and (
                    component in {"", "route_firmware"} or "route_iov" not in route_values
                ):
                    logical_slots, logical_misc = decode_route_slot_fields(coerced_bytes[1], coerced_bytes[2])
                    mapped = {
                        "route_iov": coerced_bytes[0],
                        "route_slots": logical_slots,
                        "route_misc": logical_misc,
                    }
                elif len(coerced_bytes) >= 1:
                    if component == "route_iov":
                        mapped = {"route_iov": coerced_bytes[0]}
                    elif component == "route_slots":
                        mapped = {"route_slots": coerced_bytes[0]}
                    elif component == "route_misc":
                        mapped = {"route_misc": coerced_bytes[0]}

                if mapped:
                    payloads.append((f"{origin}.route_bytes", mapped))

            if "route_fragment" in source:
                payloads.extend(
                    cls._collect_route_payloads(
                        source["route_fragment"],
                        origin=f"{origin}.route_fragment",
                    )
                )

            if "firm_data" in source:
                payloads.extend(
                    cls._collect_route_payloads(
                        source["firm_data"],
                        origin=f"{origin}.firm_data",
                    )
                )

            if "merged_data" in source:
                payloads.extend(
                    cls._collect_route_payloads(
                        source["merged_data"],
                        origin=f"{origin}.merged_data",
                    )
                )

            return payloads

        if isinstance(source, (list, tuple, set)):
            for index, item in enumerate(source):
                payloads.extend(
                    cls._collect_route_payloads(
                        item,
                        origin=f"{origin}[{index}]",
                    )
                )
            return payloads

        return payloads

    @classmethod
    def state_from_sources(
        cls,
        *sources: Any,
        defaults: dict[str, int] | None = None,
        require_complete: bool = True,
    ) -> dict[str, int]:
        """Merge fragments into one ACP route-state dictionary."""
        state: dict[str, int] = {}
        origins: dict[str, str] = {}

        def assign(field_name: str, value: Any, origin: str) -> None:
            coerced = (
                normalise_route_slots(value, allow_no_change=True)
                if field_name == "route_slots"
                else _coerce_byte(value)
            )
            if field_name in state and state[field_name] != coerced:
                raise ValueError(
                    f"Conflicting {field_name}: {state[field_name]} from {origins[field_name]} "
                    f"vs {coerced} from {origin}."
                )
            state[field_name] = coerced
            origins.setdefault(field_name, origin)

        if isinstance(defaults, dict):
            for field_name, value in defaults.items():
                if field_name in AUDIO_ROUTE_FIELDS:
                    assign(field_name, value, "defaults")

        for index, source in enumerate(sources):
            for origin, payload in cls._collect_route_payloads(source, origin=f"source[{index}]"):
                for field_name, value in payload.items():
                    assign(field_name, value, origin)

        if require_complete:
            missing = [field_name for field_name in AUDIO_ROUTE_FIELDS if field_name not in state]
            if missing:
                raise ValueError(
                    f"Incomplete route state; missing {', '.join(missing)}."
                )
        return state

    def resolve_route_state(
        self,
        *,
        sources: Iterable[Any] | None = None,
        route_iov: Any | None = None,
        route_slots: Any | None = None,
        route_misc: Any | None = None,
        require_complete: bool = True,
    ) -> dict[str, int]:
        """Resolve this component and any peers into one ACP route state."""
        resolved = self.state_from_sources(
            self.route_fragment(),
            *(list(sources or [])),
            defaults=self.route_defaults,
            require_complete=False,
        )

        overrides = {
            "route_iov": route_iov,
            "route_slots": route_slots,
            "route_misc": route_misc,
        }
        for field_name, value in overrides.items():
            if value is not None:
                resolved[field_name] = (
                    normalise_route_slots(value, allow_no_change=True)
                    if field_name == "route_slots"
                    else _coerce_byte(value)
                )

        if require_complete:
            missing = [field_name for field_name in AUDIO_ROUTE_FIELDS if field_name not in resolved]
            if missing:
                raise ValueError(
                    f"Incomplete route state for {self.__class__.__name__}; missing "
                    f"{', '.join(missing)}."
                )
        return resolved

    def route_payload(
        self,
        *,
        sources: Iterable[Any] | None = None,
        route_iov: Any | None = None,
        route_slots: Any | None = None,
        route_misc: Any | None = None,
    ) -> dict[str, int]:
        """Return one full ACP V1 route payload dictionary."""
        return self.resolve_route_state(
            sources=sources,
            route_iov=route_iov,
            route_slots=route_slots,
            route_misc=route_misc,
            require_complete=True,
        )

    def route_payload_bytes(
        self,
        *,
        sources: Iterable[Any] | None = None,
        route_iov: Any | None = None,
        route_slots: Any | None = None,
        route_misc: Any | None = None,
    ) -> bytes:
        """Return the raw 3-byte audio-route payload."""
        payload = self.route_payload(
            sources=sources,
            route_iov=route_iov,
            route_slots=route_slots,
            route_misc=route_misc,
        )
        slot_byte, misc_byte = encode_route_slot_fields(
            payload["route_slots"],
            payload["route_misc"],
        )
        return bytes([payload["route_iov"], slot_byte, misc_byte])

    def build_acp_request(
        self,
        *,
        sources: Iterable[Any] | None = None,
        route_iov: Any | None = None,
        route_slots: Any | None = None,
        route_misc: Any | None = None,
        dest_id: Any = COORDINATOR_DEST_ID,
        seq: Any = 0,
        ack_required: bool = True,
        cobs: bool = True,
    ) -> dict[str, Any]:
        """Build one ACP V1 `AUDIO_ROUTE_SET` request packet definition."""
        resolved_dest_id = _coerce_byte(dest_id)
        if resolved_dest_id == self.BROADCAST_DEST_ID and _coerce_bool(ack_required):
            raise ValueError("Broadcast AUDIO_ROUTE_SET packets must clear ACK_REQ.")

        cmd = self.AUDIO_ROUTE_SET_OPCODE & 0x3F
        if _coerce_bool(ack_required):
            cmd |= 0x40

        return {
            "cmd": cmd,
            "dest_id": resolved_dest_id,
            "seq": _coerce_byte(seq),
            "data": self.route_payload(
                sources=sources,
                route_iov=route_iov,
                route_slots=route_slots,
                route_misc=route_misc,
            ),
            "cobs": _coerce_bool(cobs, default=True),
        }

    def packets(
        self,
        *,
        sources: Iterable[Any] | None = None,
        route_iov: Any | None = None,
        route_slots: Any | None = None,
        route_misc: Any | None = None,
        dest_id: Any = COORDINATOR_DEST_ID,
        seq: Any = 0,
        ack_required: bool = True,
        cobs: bool = True,
    ) -> list[bytes]:
        """Encode this component and any peers into one outbound ACP packet."""
        packet = self.build_acp_request(
            sources=sources,
            route_iov=route_iov,
            route_slots=route_slots,
            route_misc=route_misc,
            dest_id=dest_id,
            seq=seq,
            ack_required=ack_required,
            cobs=cobs,
        )
        return [self._packet_to_bytes(packet)]

    def firm(
        self,
        port: str | None = None,
        *,
        sources: Iterable[Any] | None = None,
        route_iov: Any | None = None,
        route_slots: Any | None = None,
        route_misc: Any | None = None,
        dest_id: Any = COORDINATOR_DEST_ID,
        seq: Any = 0,
        ack_required: bool = True,
        cobs: bool = True,
        baudrate: int = HoustonObject.DEFAULT_BAUDRATE,
        timeout: float = 0.25,
        inter_packet_delay: float = 0.0,
        line_ending: bytes = b"",
        writer: Any | None = None,
    ) -> list[bytes]:
        """Send one complete ACP V1 audio-route update."""
        packet = self.build_acp_request(
            sources=sources,
            route_iov=route_iov,
            route_slots=route_slots,
            route_misc=route_misc,
            dest_id=dest_id,
            seq=seq,
            ack_required=ack_required,
            cobs=cobs,
        )
        previous_firm_data = self.firm_data
        try:
            self.firm_data = [packet]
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

    def to_dict(self) -> dict[str, Any]:
        """Serialise this route component with a synced fragment payload."""
        self._sync_firm_data()
        payload = super().to_dict()
        payload["route_bytes"] = [self.route_byte]
        payload["route_defaults"] = dict(self.route_defaults)
        payload["extra"] = deepcopy(self.extra)
        return payload

    def merge(self, include_missing: bool = True, max_depth: int = 20) -> dict[str, Any]:
        """Flatten this component and expose any merged route-state snapshot."""
        self._sync_firm_data()
        merged = super().merge(include_missing=include_missing, max_depth=max_depth)
        merged["route_fragment"] = self.route_fragment()
        route_state = self.state_from_sources(
            merged.get("firm_data", []),
            defaults=self.route_defaults,
            require_complete=False,
        )
        if route_state:
            merged["route_state"] = route_state
        return merged

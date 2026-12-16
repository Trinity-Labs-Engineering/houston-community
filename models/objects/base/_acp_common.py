"""Shared ACP V1 helpers for HoustonObject command models."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from typing import Any, ClassVar, Iterable

from .lib.pytarix.models.nasa import HoustonObject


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


def _coerce_u16(value: Any, *, field_name: str) -> int:
    """Coerce one value into a little-endian-safe uint16."""
    if isinstance(value, bool):
        parsed = int(value)
    elif isinstance(value, int):
        parsed = value
    elif isinstance(value, float) and value.is_integer():
        parsed = int(value)
    elif isinstance(value, str):
        text = _clean_text(value).lower()
        base = 16 if text.startswith("0x") else 10
        parsed = int(text, base)
    else:
        raise ValueError(f"{field_name} must be an integer in the range 0..65535.")

    if parsed < 0 or parsed > 0xFFFF:
        raise ValueError(f"{field_name} must be an integer in the range 0..65535.")
    return parsed


def _safe_float(value: Any, fallback: float) -> float:
    """Coerce one value to float safely."""
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return fallback
    if parsed != parsed:
        return fallback
    return parsed


def _clamp_float(value: Any, minimum: float, maximum: float, *, fallback: float) -> float:
    """Clamp one numeric value into a provided range."""
    low = float(min(minimum, maximum))
    high = float(max(minimum, maximum))
    return max(low, min(high, _safe_float(value, fallback)))


def _normalise_hex_colour(value: str) -> tuple[int, int, int] | None:
    """Attempt to parse one hex colour string."""
    text = _clean_text(value).lstrip("#")
    if len(text) == 3:
        text = "".join(char * 2 for char in text)
    if len(text) != 6:
        return None
    try:
        return (
            int(text[0:2], 16),
            int(text[2:4], 16),
            int(text[4:6], 16),
        )
    except ValueError:
        return None


def _coerce_rgb(value: Any, *, fallback: tuple[int, int, int] = (255, 255, 255)) -> tuple[int, int, int]:
    """Normalise one RGB triplet."""
    if isinstance(value, str):
        parsed = _normalise_hex_colour(value)
        if parsed is not None:
            return parsed

    if isinstance(value, dict):
        candidates = (
            value.get("rgb"),
            value.get("colour"),
            value.get("color"),
        )
        for candidate in candidates:
            try:
                return _coerce_rgb(candidate, fallback=fallback)
            except ValueError:
                continue
        if {"r", "g", "b"}.issubset(value):
            return tuple(_coerce_byte(value[channel]) for channel in ("r", "g", "b"))  # type: ignore[return-value]

    if isinstance(value, (list, tuple)) and len(value) >= 3:
        return tuple(_coerce_byte(component) for component in value[:3])  # type: ignore[return-value]

    if value is None:
        return fallback
    raise ValueError(f"Unsupported RGB payload: {value!r}")


@dataclass
class ACPCommandObject(HoustonObject):
    """HoustonObject base class for one outbound ACP V1 command state."""

    command_defaults: dict[str, Any] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)

    DEFAULT_DEST_ID: ClassVar[int] = 0x01
    BROADCAST_DEST_ID: ClassVar[int] = 0xFF
    COMMAND_KIND: ClassVar[str] = "acp_command"

    def __post_init__(self) -> None:
        super().__post_init__()
        self.command_defaults = self._normalise_command_defaults(self.command_defaults)
        self.extra = deepcopy(self.extra) if isinstance(self.extra, dict) else {}
        self._sync_firm_data()

    @property
    def acp_opcode(self) -> int:
        """Return the 6-bit ACP opcode for this object's default command."""
        raise NotImplementedError

    def acp_data(self) -> bytes:
        """Return the default DATA payload for this object's ACP command."""
        raise NotImplementedError

    @classmethod
    def _normalise_command_defaults(cls, source: Any) -> dict[str, Any]:
        """Normalise persisted per-object ACP send defaults."""
        defaults = dict(source) if isinstance(source, dict) else {}
        return {
            "dest_id": _coerce_byte(defaults.get("dest_id", cls.DEFAULT_DEST_ID)),
            "seq": _coerce_byte(defaults.get("seq", 0)),
            "ack_required": _coerce_bool(defaults.get("ack_required", True), default=True),
            "cobs": _coerce_bool(defaults.get("cobs", True), default=True),
        }

    def _build_request(
        self,
        *,
        opcode: int | None = None,
        data: Iterable[Any] | bytes | bytearray | memoryview = b"",
        dest_id: Any | None = None,
        seq: Any | None = None,
        ack_required: bool | None = None,
        cobs: bool | None = None,
    ) -> dict[str, Any]:
        """Build one ACP request packet definition."""
        resolved_opcode = _coerce_byte(self.acp_opcode if opcode is None else opcode) & 0x3F
        resolved_dest_id = _coerce_byte(
            self.command_defaults["dest_id"] if dest_id is None else dest_id
        )
        resolved_seq = _coerce_byte(self.command_defaults["seq"] if seq is None else seq)
        resolved_ack = _coerce_bool(
            self.command_defaults["ack_required"] if ack_required is None else ack_required,
            default=True,
        )
        resolved_cobs = _coerce_bool(
            self.command_defaults["cobs"] if cobs is None else cobs,
            default=True,
        )

        if resolved_dest_id == self.BROADCAST_DEST_ID and resolved_ack:
            raise ValueError("Broadcast ACP requests must clear ACK_REQ.")

        cmd = resolved_opcode | (0x40 if resolved_ack else 0x00)
        payload = bytes(_coerce_byte(item) for item in bytes(data))
        return {
            "cmd": cmd,
            "dest_id": resolved_dest_id,
            "seq": resolved_seq,
            "data": list(payload),
            "cobs": resolved_cobs,
        }

    def build_acp_request(
        self,
        *,
        dest_id: Any | None = None,
        seq: Any | None = None,
        ack_required: bool | None = None,
        cobs: bool | None = None,
    ) -> dict[str, Any]:
        """Build the default ACP request for this object."""
        return self._build_request(
            data=self.acp_data(),
            dest_id=dest_id,
            seq=seq,
            ack_required=ack_required,
            cobs=cobs,
        )

    def _sync_firm_data(self) -> None:
        """Refresh `firm_data` to the default ACP request."""
        self.firm_data = [self.build_acp_request()]

    def packets(
        self,
        *,
        dest_id: Any | None = None,
        seq: Any | None = None,
        ack_required: bool | None = None,
        cobs: bool | None = None,
    ) -> list[bytes]:
        """Encode this object's default ACP request into bytes."""
        packet = self.build_acp_request(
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
        dest_id: Any | None = None,
        seq: Any | None = None,
        ack_required: bool | None = None,
        cobs: bool | None = None,
        baudrate: int = HoustonObject.DEFAULT_BAUDRATE,
        timeout: float = 0.25,
        inter_packet_delay: float = 0.0,
        line_ending: bytes = b"",
        writer: Any | None = None,
    ) -> list[bytes]:
        """Send this object's default ACP request."""
        packet = self.build_acp_request(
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
        """Serialise this object as a HoustonObject document."""
        self._sync_firm_data()
        payload = super().to_dict()
        payload["command_defaults"] = dict(self.command_defaults)
        payload["extra"] = deepcopy(self.extra)
        return payload

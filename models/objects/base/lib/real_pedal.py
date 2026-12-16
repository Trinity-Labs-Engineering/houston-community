"""real_pedal.py - HoustonObject model for one physical pedal assignment."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from re import sub
from typing import Any

from .pytarix.models.nasa import HoustonObject
from ..color import normalise_hex_color


LEGACY_REAL_PEDAL_COLOR_MAP = {
    "from-slate-600 to-slate-700": "from-blue-600 to-blue-700",
    "from-slate-500 to-slate-600": "from-sky-600 to-sky-700",
    "from-zinc-600 to-zinc-700": "from-violet-600 to-violet-700",
    "from-zinc-700 to-zinc-800": "from-indigo-600 to-indigo-700",
    "from-zinc-950 to-zinc-900": "from-fuchsia-600 to-fuchsia-700",
    "from-gray-600 to-gray-700": "from-teal-600 to-teal-700",
    "from-gray-500 to-zinc-600": "from-cyan-600 to-cyan-700",
}
DEFAULT_PEDAL_COLOR = "#2563EB"
DEFAULT_PEDAL_SHAPE = "rounded"


def _clean_text(value: Any) -> str:
    """Normalise one string-like value."""
    return str(value or "").strip()


def _slug(value: Any, fallback: str = "real-pedal") -> str:
    """Create one filesystem-safe token."""
    cleaned = sub(r"[^a-zA-Z0-9]+", "-", str(value or "").strip().lower())
    cleaned = sub(r"-{2,}", "-", cleaned).strip("-")
    return cleaned or fallback


def _coerce_bool(value: Any, default: bool = False) -> bool:
    """Coerce one loosely-typed boolean value."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in {"1", "true", "yes", "on"}:
            return True
        if lowered in {"0", "false", "no", "off"}:
            return False
    return default


def _coerce_slot_index(value: Any, fallback: int = 0) -> int:
    """Coerce one slot index into a non-negative integer."""
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = fallback
    return max(0, parsed)


def _normalise_bus(value: Any, fallback: str = "A") -> str:
    """Normalise one bus token to `A` or `B`."""
    text = _clean_text(value).upper()
    return text if text in {"A", "B"} else fallback


def _normalise_loop_id(value: Any, *, slot_index: int = 0) -> str:
    """Normalise one physical loop identifier."""
    text = _clean_text(value).upper()
    if text:
        digits = "".join(char for char in text if char.isdigit())
        if digits:
            return f"L{digits}"
        return text
    return f"L{slot_index + 1}"


def normalise_pedal_color(value: Any) -> str:
    """Normalise persisted pedal colours to one canonical hex value."""
    cleaned = _clean_text(value)
    if not cleaned:
        return DEFAULT_PEDAL_COLOR
    return normalise_hex_color(LEGACY_REAL_PEDAL_COLOR_MAP.get(cleaned, cleaned), DEFAULT_PEDAL_COLOR)


def _resolve_enabled(payload: dict[str, Any], metadata: dict[str, Any], default: bool = True) -> bool:
    """Resolve one pedal enabled/active flag from legacy fields."""
    raw_bypassed = payload.get("bypassed", metadata.get("bypassed"))
    if isinstance(raw_bypassed, bool):
        return not raw_bypassed

    raw_enabled = payload.get("enabled", metadata.get("enabled"))
    if isinstance(raw_enabled, bool):
        return raw_enabled

    raw_active = payload.get("active", metadata.get("active"))
    if isinstance(raw_active, bool):
        return raw_active

    return default


def _trim_metadata(source: Any) -> dict[str, Any]:
    """Preserve only non-redundant metadata keys."""
    metadata = deepcopy(source) if isinstance(source, dict) else {}
    for redundant_key in (
        "active",
        "bus",
        "bypassed",
        "color",
        "colour",
        "enabled",
        "loop_id",
        "parameter_defs",
        "parameters",
        "slot_index",
    ):
        metadata.pop(redundant_key, None)
    return metadata


@dataclass
class RealPedal(HoustonObject):
    """HoustonObject-backed physical pedal assignment entry."""

    type: str = "RealPedal"
    id: str = ""
    category: str = "effect"
    loop_id: str = ""
    bus: str = "A"
    slot_index: int = 0
    enabled: bool = True
    color: str = DEFAULT_PEDAL_COLOR
    shape: str = DEFAULT_PEDAL_SHAPE
    is_fixed: bool = False
    midiCapable: bool = False
    midiLibraryId: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        super().__post_init__()
        self.type = "RealPedal"
        self.id = _clean_text(self.id) or _slug(self.name or "real-pedal")
        self.category = _clean_text(self.category) or "effect"
        self.slot_index = _coerce_slot_index(self.slot_index)
        self.bus = _normalise_bus(self.bus)
        self.loop_id = _normalise_loop_id(self.loop_id, slot_index=self.slot_index)
        self.enabled = _coerce_bool(self.enabled, default=True)
        self.color = normalise_pedal_color(self.color)
        self.shape = _clean_text(self.shape) or DEFAULT_PEDAL_SHAPE
        self.is_fixed = _coerce_bool(self.is_fixed, default=False)
        self.midiCapable = _coerce_bool(self.midiCapable)
        self.midiLibraryId = _clean_text(self.midiLibraryId)
        self.metadata = dict(self.metadata or {})
        self.extra = dict(self.extra or {})
        self.metadata.setdefault("source_id", self.id)

    @classmethod
    def from_dict(
        cls,
        source: dict[str, Any],
        *,
        default_bus: str = "A",
        default_slot_index: int = 0,
    ) -> "RealPedal":
        """Build one RealPedal from HoustonObject or legacy bus-entry data."""
        payload = source if isinstance(source, dict) else {}
        metadata = dict(payload.get("metadata", {})) if isinstance(payload.get("metadata"), dict) else {}

        pedal_id = _clean_text(payload.get("id") or payload.get("pedal_id") or metadata.get("source_id"))
        name = _clean_text(payload.get("name")) or pedal_id or f"Real Pedal {default_slot_index + 1}"
        slot_index = _coerce_slot_index(
            payload.get("slot_index", metadata.get("slot_index", default_slot_index)),
            fallback=default_slot_index,
        )
        bus = _normalise_bus(payload.get("bus", metadata.get("bus", default_bus)), fallback=default_bus)
        loop_id = _normalise_loop_id(payload.get("loop_id", metadata.get("loop_id")), slot_index=slot_index)
        enabled = _resolve_enabled(payload, metadata, default=True)
        color = normalise_pedal_color(
            payload.get("color")
            or metadata.get("color")
            or payload.get("colour")
            or metadata.get("colour")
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
            "id",
            "pedal_id",
            "category",
            "loop_id",
            "bus",
            "slot_index",
            "enabled",
            "active",
            "bypassed",
            "color",
            "colour",
            "shape",
            "is_fixed",
            "midiCapable",
            "midiLibraryId",
            "parameters",
            "parameter_defs",
            "metadata",
            "extra",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        return cls(
            name=name,
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=str(payload.get("type") or "RealPedal"),
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            id=pedal_id or _slug(name),
            category=_clean_text(payload.get("category")) or "effect",
            loop_id=loop_id,
            bus=bus,
            slot_index=slot_index,
            enabled=enabled,
            color=color,
            shape=_clean_text(payload.get("shape")) or DEFAULT_PEDAL_SHAPE,
            is_fixed=_coerce_bool(payload.get("is_fixed"), default=False),
            midiCapable=_coerce_bool(payload.get("midiCapable", metadata.get("midiCapable"))),
            midiLibraryId=_clean_text(payload.get("midiLibraryId", metadata.get("midiLibraryId"))),
            metadata=_trim_metadata(metadata),
            extra=extra,
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise this object as a lean HoustonObject document."""
        payload = super().to_dict()
        payload["metadata"] = deepcopy(self.metadata)
        payload["extra"] = deepcopy(self.extra)
        return payload

    def to_legacy_dict(self) -> dict[str, Any]:
        """Serialise this object in the UI-facing hardware-slot payload shape."""
        metadata = deepcopy(self.metadata)
        metadata["source_id"] = self.id
        metadata["slot_index"] = self.slot_index
        metadata["loop_id"] = self.loop_id
        metadata["bus"] = self.bus
        metadata["color"] = self.color
        payload = {
            "id": self.id,
            "name": self.name,
            "category": self.category,
            "shape": self.shape,
            "loop_id": self.loop_id,
            "enabled": bool(self.enabled),
            "is_fixed": bool(self.is_fixed),
            "midiCapable": bool(self.midiCapable),
            "midiLibraryId": self.midiLibraryId,
            "metadata": metadata,
        }
        knobs = self.extra.get("knobs") if isinstance(self.extra, dict) else None
        if isinstance(knobs, list):
            payload["knobs"] = deepcopy(knobs)
        return payload

"""Reference-based physical pedal assignments for presets."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
import json
from pathlib import Path
from typing import Any

from .pytarix.models.nasa import HoustonObject
from .real_library import find_data_root, relative_reference, save_shared_pedal
from .real_pedal import RealPedal, normalise_pedal_color


CURRENT_SCHEMA_VERSION = "2.0"


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _extract_loop_number(loop_id: Any) -> int | None:
    digits = "".join(char for char in _clean_text(loop_id) if char.isdigit())
    if not digits:
        return None
    try:
        number = int(digits)
    except (TypeError, ValueError):
        return None
    return number if 1 <= number <= 7 else None


def _normalise_bus_entries(source: Any) -> list[Any]:
    if not isinstance(source, list):
        return []
    return [deepcopy(entry) for entry in source if isinstance(entry, (dict, str, Path))]


def _normalise_mapping(source: Any) -> dict[str, Any]:
    return deepcopy(source) if isinstance(source, dict) else {}


def _normalise_assignments(source: Any) -> list[dict[str, Any]]:
    if not isinstance(source, list):
        return []
    output: list[dict[str, Any]] = []
    for entry in source:
        if not isinstance(entry, dict):
            continue
        try:
            pedal_index = int(entry.get("pedal", entry.get("pedal_index", -1)))
            slot_index = max(0, int(entry.get("slot", entry.get("slot_index", 0))))
        except (TypeError, ValueError):
            continue
        if pedal_index < 0:
            continue
        bus = _clean_text(entry.get("bus")).upper()
        if bus not in {"A", "B"}:
            bus = "A"
        loop_id = _clean_text(entry.get("loop", entry.get("loop_id"))).upper()
        if not loop_id:
            loop_id = f"L{slot_index + 1}"
        assignment: dict[str, Any] = {
            "pedal": pedal_index,
            "loop": loop_id,
            "bus": bus,
            "slot": slot_index,
            "enabled": entry.get("enabled") is not False,
        }
        if entry.get("fixed") is True or entry.get("is_fixed") is True:
            assignment["fixed"] = True
        output.append(assignment)
    return output


def _pedal_sort_key(pedal: RealPedal) -> tuple[int, int, str]:
    loop_number = _extract_loop_number(pedal.loop_id)
    return (pedal.slot_index, loop_number if loop_number is not None else 99, pedal.name.lower())


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        with open(path, "r", encoding="utf-8") as stream:
            payload = json.load(stream)
    except (OSError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


@dataclass
class RealConfig(HoustonObject):
    """Compact preset assignments referencing the shared real-pedal library."""

    type: str = "RealConfig"
    schema_version: str = CURRENT_SCHEMA_VERSION
    bus_a: list[Any] = field(default_factory=list)
    bus_b: list[Any] = field(default_factory=list)
    slot_map: dict[str, Any] = field(default_factory=dict)
    assignments: list[dict[str, Any]] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        super().__post_init__()
        self.type = "RealConfig"
        self.schema_version = CURRENT_SCHEMA_VERSION
        self.bus_a = _normalise_bus_entries(self.bus_a)
        self.bus_b = _normalise_bus_entries(self.bus_b)
        self.slot_map = _normalise_mapping(self.slot_map)
        self.assignments = _normalise_assignments(self.assignments)
        self.metadata = _normalise_mapping(self.metadata)
        self.extra = _normalise_mapping(self.extra)

    def _dependency_payload(self, reference: Any) -> dict[str, Any] | None:
        text = _clean_text(reference)
        if not text:
            return None
        path = Path(text).expanduser()
        if not path.is_absolute():
            base = Path(self.path).resolve().parent if self.path else Path.cwd()
            path = base / path
        return _read_json(path.resolve())

    def _legacy_pedals(self) -> list[RealPedal]:
        pedals: list[RealPedal] = []
        for bus, entries in (("A", self.bus_a), ("B", self.bus_b)):
            for index, entry in enumerate(entries):
                if isinstance(entry, dict):
                    pedals.append(RealPedal.from_dict(entry, default_bus=bus, default_slot_index=index))
        if pedals:
            return pedals
        for reference in self.data:
            payload = self._dependency_payload(reference)
            if payload is None:
                continue
            if _clean_text(payload.get("type")).lower() != "realpedal":
                continue
            if any(key in payload for key in ("loop_id", "bus", "slot_index", "enabled")):
                pedals.append(RealPedal.from_dict(payload))
        return pedals

    def _compact_metadata(self) -> dict[str, Any]:
        metadata = deepcopy(self.metadata)
        metadata.pop("preset_path", None)
        metadata.pop("storage_scope", None)
        metadata.pop("storageScope", None)
        metadata.pop("board_reference", None)
        return metadata

    def prepare_for_storage(self, path: str | Path | None = None) -> None:
        """Move pedal definitions to the shared library and retain assignments."""
        target = self._ensure_target_path(path)
        self.path = str(target)
        data_root = find_data_root(target)

        shared_dir = (data_root / "real-pedals").resolve()
        references_are_shared = bool(self.data) and all(
            Path(reference).expanduser().resolve().parent == shared_dir
            for reference in self.data
        )
        if self.assignments and references_are_shared and not self.bus_a and not self.bus_b:
            self.data = self._normalise_data_references(self.data)
            self.metadata = self._compact_metadata()
            return

        pedals = self._pedals_from_assignments() if self.assignments else self._legacy_pedals()
        references: list[str] = []
        reference_indexes: dict[str, int] = {}
        assignments: list[dict[str, Any]] = []
        for pedal in pedals:
            source = pedal.to_dict()
            shared_path = save_shared_pedal(data_root, source, overwrite=False)
            key = str(shared_path)
            if key not in reference_indexes:
                reference_indexes[key] = len(references)
                references.append(key)
            assignment: dict[str, Any] = {
                "pedal": reference_indexes[key],
                "loop": pedal.loop_id,
                "bus": pedal.bus,
                "slot": pedal.slot_index,
                "enabled": bool(pedal.enabled),
            }
            if pedal.is_fixed:
                assignment["fixed"] = True
            assignments.append(assignment)

        self.data = self._normalise_data_references(references)
        self.assignments = assignments
        self.bus_a = []
        self.bus_b = []
        self.slot_map = {}
        self.metadata = self._compact_metadata()
        self.extra = {}

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "RealConfig":
        payload = source if isinstance(source, dict) else {}
        known_keys = {
            "name", "creation_time", "last_save_time", "type", "path", "c1", "c2",
            "data", "firm_data", "schema_version", "bus_a", "bus_b", "slot_map",
            "assignments", "metadata", "extra", "merged_data", "merged_paths", "missing_data",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))
        return cls(
            name=_clean_text(payload.get("name")) or "Real Config",
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=_clean_text(payload.get("type")) or "RealConfig",
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            schema_version=_clean_text(payload.get("schema_version")) or CURRENT_SCHEMA_VERSION,
            bus_a=payload.get("bus_a", []),
            bus_b=payload.get("bus_b", []),
            slot_map=payload.get("slot_map", {}),
            assignments=payload.get("assignments", []),
            metadata=payload.get("metadata", {}),
            extra=extra,
        )

    def to_dict(self) -> dict[str, Any]:
        """Serialise a readable index with shared references and local state."""
        owner = Path(self.path).resolve() if self.path else None
        references = [
            relative_reference(owner, reference) if owner is not None else str(reference)
            for reference in self.data
        ]
        payload: dict[str, Any] = {
            "name": self.name,
            "type": "RealConfig",
            "path": self.path,
            "schema_version": CURRENT_SCHEMA_VERSION,
            "data": references,
            "assignments": deepcopy(self.assignments),
        }
        metadata = self._compact_metadata()
        if metadata:
            payload["metadata"] = metadata
        return payload

    def _pedals_from_assignments(self) -> list[RealPedal]:
        pedals: list[RealPedal] = []
        for assignment in self.assignments:
            pedal_index = assignment.get("pedal")
            if not isinstance(pedal_index, int) or not (0 <= pedal_index < len(self.data)):
                continue
            payload = self._dependency_payload(self.data[pedal_index])
            if payload is None:
                continue
            source = deepcopy(payload)
            source.update(
                {
                    "loop_id": assignment.get("loop"),
                    "bus": assignment.get("bus"),
                    "slot_index": assignment.get("slot"),
                    "enabled": assignment.get("enabled") is not False,
                    "is_fixed": assignment.get("fixed") is True,
                }
            )
            metadata = source.get("metadata", {}) if isinstance(source.get("metadata"), dict) else {}
            metadata["source_id"] = _clean_text(source.get("id"))
            source["metadata"] = metadata
            pedals.append(RealPedal.from_dict(source))
        return pedals

    def merge(self, include_missing: bool = True, max_depth: int = 20) -> dict[str, Any]:
        merged = super().merge(include_missing=include_missing, max_depth=max_depth)
        pedals = self._pedals_from_assignments()
        if not pedals:
            for dependency in merged.get("merged_data", []):
                if not isinstance(dependency, dict):
                    continue
                if _clean_text(dependency.get("type")).lower() == "realpedal":
                    pedals.append(RealPedal.from_dict(dependency))
        if not pedals:
            pedals = self._legacy_pedals()

        pedals.sort(key=_pedal_sort_key)
        bus_a = [pedal.to_legacy_dict() for pedal in pedals if pedal.bus == "A"]
        bus_b = [pedal.to_legacy_dict() for pedal in pedals if pedal.bus == "B"]
        slot_map: dict[str, Any] = {}
        for pedal in pedals:
            loop_number = _extract_loop_number(pedal.loop_id)
            if loop_number is None:
                continue
            slot_map[str(loop_number)] = {
                "id": pedal.id,
                "name": pedal.name,
                "category": pedal.category,
                "enabled": bool(pedal.enabled),
                "metadata": {
                    "source_id": pedal.id,
                    "slot_index": pedal.slot_index,
                    "loop_id": pedal.loop_id,
                    "bus": pedal.bus,
                    "color": normalise_pedal_color(pedal.color),
                },
            }
        merged["bus_a"] = bus_a
        merged["bus_b"] = bus_b
        merged["slot_map"] = slot_map
        return merged

    def save(self, path: str | Path | None = None) -> Path:
        target = self._ensure_target_path(path)
        self.prepare_for_storage(target)
        saved_path = super().save(target)
        legacy_dir = (target.parent / "real-pedals").resolve()
        shared_dir = (find_data_root(target) / "real-pedals").resolve()
        if legacy_dir != shared_dir and legacy_dir.exists():
            for legacy_path in legacy_dir.glob("*.json"):
                legacy_path.unlink()
            try:
                legacy_dir.rmdir()
            except OSError:
                pass
        return saved_path

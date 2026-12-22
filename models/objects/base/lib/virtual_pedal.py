'''virtual_pedal.py - HoustonObject-native virtual effect model.'''

from __future__ import annotations

from .artemis_eq_migration import migrate_artemis_eq
from .tempo_control_migration import migrate_tempo_controls
from .modulation_controls import refresh_modulation_definitions
from .delay_controls import refresh_delay_definitions
from .digital_delay_defaults import repair_digital_delay_defaults

from copy import deepcopy
from dataclasses import dataclass, field
from functools import lru_cache
import json
from pathlib import Path
from re import sub
from typing import Any

from .pytarix.models.nasa import HoustonObject
from ..color import normalise_hex_color


CATEGORY_COLORS = {
    "amp": "#71717A",
    "boost": "#22D3EE",
    "comp": "#22C55E",
    "delay": "#3B82F6",
    "dist": "#DC2626",
    "drive": "#F59E0B",
    "eq": "#8B5CF6",
    "fuzz": "#E11D48",
    "mod": "#D946EF",
    "neural": "#71717A",
    "reverb": "#6366F1",
    "virtual": "#475569",
    "wah": "#EC4899",
}
DEFAULT_PEDAL_COLOR = CATEGORY_COLORS["virtual"]
CURRENT_SCHEMA_VERSION = "2.0"

_WAH_CATALOG_PATH = Path(__file__).parent / "pytarix/models/pedals/lib/Wah.json"
_WAH_RENAMES = [
    entry for entry in json.loads(_WAH_CATALOG_PATH.read_text(encoding="utf-8"))
    if "legacy_name" in entry
]
_WAH_BY_ID = {
    identifier: entry for entry in _WAH_RENAMES for identifier in (entry["source_id"], entry["id"])
}
_WAH_BY_NAME = {
    name.lower(): entry for entry in _WAH_RENAMES for name in (entry["name"], entry["legacy_name"])
}

# These values describe catalog presentation, rather than the state of one
# pedal instance.  The catalog/UI reconstruct them when a stored stack is
# hydrated, so repeating them in every preset only makes the preset portable
# to paths and screen layouts that may already be stale.
DERIVED_METADATA_KEYS = {
    "category_source",
    "family",
    "image_aspect_ratio",
    "image_knob_positions",
    "image_knob_size",
    "image_trim_color",
    "model_name",
}
STANDARD_AMP_IMAGE_NAMES = {
    "B-15.jpg",
    "Blackstar.png",
    "Fender.jpg",
    "Hiwatt.png",
    "JTM-45.png",
    "Markbass.jpg",
    "Matamp.png",
    "Orange.jpg",
    "Peavey.png",
    "Silver Jubilee.jpg",
    "SVT.png",
    "Vox.png",
}


def parameter_key(value: str, fallback: str) -> str:
    '''Normalise one UI parameter identifier.'''
    cleaned = sub(r"[^a-zA-Z0-9]+", "_", str(value).strip().lower()).strip("_")
    return cleaned or fallback


def parameter_token(value: str) -> str:
    '''Create one canonical fuzzy-match token.'''
    return _cached_parameter_token(str(value))


@lru_cache(maxsize=4096)
def _cached_parameter_token(value: str) -> str:
    # Definitions repeat across every preset in the resident song pool. Tokens
    # are immutable, so sharing this bounded lookup needs no model invalidation.
    return sub(r"[^a-zA-Z0-9]+", "", value.strip().lower())


def normalise_pot_type(value: Any) -> str:
    '''Normalise one pot type token.'''
    return str(value or "").strip().lower()


def is_toggle_pot_type(value: Any) -> bool:
    '''Return whether one parameter is binary.'''
    return normalise_pot_type(value) == "toggle"


def is_stepped_pot_type(value: Any) -> bool:
    '''Return whether one parameter should snap to steps.'''
    return normalise_pot_type(value) in {"stepped pot", "integer pot"}


def safe_float(value: Any, fallback: float) -> float:
    '''Coerce one value to float safely.'''
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return fallback
    if parsed != parsed:
        return fallback
    return parsed


def clamp(value: float, minimum: float, maximum: float) -> float:
    '''Clamp a float into the provided range.'''
    low = float(min(minimum, maximum))
    high = float(max(minimum, maximum))
    return max(low, min(high, float(value)))


def parameter_step_size(pot_type: Any = "", step: Any = None) -> float | None:
    '''Resolve the effective step size for one parameter.'''
    if not is_stepped_pot_type(pot_type):
        return None
    resolved = abs(safe_float(step, 1.0))
    return resolved or 1.0


def default_parameter_value(
    minimum: float,
    maximum: float,
    pot_type: Any = "",
    step: Any = None,
) -> float:
    '''Choose the preferred default value for one parameter definition.'''
    low = float(min(minimum, maximum))
    if is_toggle_pot_type(pot_type):
        return low
    default_value = float(minimum) + ((float(maximum) - float(minimum)) / 2.0)
    step_size = parameter_step_size(pot_type, step)
    if step_size is None:
        return default_value
    stepped_index = round((clamp(default_value, minimum, maximum) - low) / step_size)
    return clamp(low + (stepped_index * step_size), minimum, maximum)


def coerce_parameter_value(
    value: Any,
    minimum: float,
    maximum: float,
    pot_type: Any = "",
    step: Any = None,
) -> float:
    '''Clamp and snap one parameter value to its definition.'''
    fallback = default_parameter_value(minimum, maximum, pot_type, step)
    bounded = clamp(safe_float(value, fallback), minimum, maximum)
    if not is_toggle_pot_type(pot_type):
        step_size = parameter_step_size(pot_type, step)
        if step_size is None:
            return bounded
        low = float(min(minimum, maximum))
        stepped_index = round((bounded - low) / step_size)
        return clamp(low + (stepped_index * step_size), minimum, maximum)
    low = float(min(minimum, maximum))
    high = float(max(minimum, maximum))
    threshold = low + ((high - low) / 2.0)
    return high if bounded >= threshold else low


def normalise_parameter_definitions(source: Any) -> list[dict[str, Any]]:
    '''Normalise parameter metadata consumed by UI and runtime helpers.'''
    if not isinstance(source, list):
        return []

    normalised: list[dict[str, Any]] = []
    seen: set[str] = set()
    for index, raw_definition in enumerate(source):
        if not isinstance(raw_definition, dict):
            continue

        fallback_key = f"param_{index + 1}"
        key_seed = (
            raw_definition.get("key")
            or raw_definition.get("display_name")
            or raw_definition.get("label")
            or raw_definition.get("gtx_name")
            or fallback_key
        )
        key_base = parameter_key(str(key_seed), fallback_key)
        key = key_base
        suffix = 2
        while key in seen:
            key = f"{key_base}_{suffix}"
            suffix += 1
        seen.add(key)

        display_name = str(
            raw_definition.get("display_name")
            or raw_definition.get("label")
            or key.replace("_", " ").title()
        )
        gtx_name = str(raw_definition.get("gtx_name") or "").strip()
        minimum = safe_float(raw_definition.get("min", raw_definition.get("min_val", 0.0)), 0.0)
        maximum = safe_float(raw_definition.get("max", raw_definition.get("max_val", 1.0)), 1.0)
        pot_type = str(raw_definition.get("pot_type") or raw_definition.get("type") or "Pot")
        step = raw_definition.get("step")
        raw_default = raw_definition.get(
            "default_value",
            raw_definition.get("default_val"),
        )
        default_value = (
            coerce_parameter_value(raw_default, minimum, maximum, pot_type, step)
            if isinstance(raw_default, (int, float))
            else default_parameter_value(minimum, maximum, pot_type, step)
        )

        normalised.append(
            {
                "key": key,
                "display_name": display_name,
                "label": display_name,
                "gtx_name": gtx_name,
                "pot_type": pot_type,
                "min": float(minimum),
                "max": float(maximum),
                "default_value": default_value,
                "step": safe_float(step, 1.0) if step is not None else None,
                **({"hidden": True} if raw_definition.get("hidden") is True else {}),
            }
        )
    return normalised


def _normalise_parameters(source: Any) -> dict[str, float]:
    '''Normalise one raw parameter mapping.'''
    if not isinstance(source, dict):
        return {}

    normalised: dict[str, float] = {}
    for key, raw_value in source.items():
        try:
            normalised[str(key)] = float(raw_value)
        except (TypeError, ValueError):
            continue
    return normalised


def materialise_parameters(
    raw_parameters: dict[str, float],
    parameter_defs: list[dict[str, Any]],
    *,
    split_amp: bool = False,
) -> dict[str, float]:
    '''Map raw parameter values to normalised keys with range clamping.'''
    if not parameter_defs:
        return dict(raw_parameters)

    lookup = {
        parameter_token(key): value
        for key, value in raw_parameters.items()
        if parameter_token(key)
    }
    materialised: dict[str, float] = {}
    used_tokens: set[str] = set()

    stage_keys = (
        {parameter_token(d["key"]) for d in parameter_defs if d.get("key")}
        if split_amp else set()
    )
    for definition in parameter_defs:
        key = str(definition.get("key") or "")
        if not key:
            continue

        # Early split-amp UI builds persisted an updated control under its
        # Guitarix transport name while leaving the canonical key at its old
        # default.  Prefer that alias when both are present, then materialise
        # the result under the canonical key below.
        candidates = (
            str(definition.get("gtx_name") or ""),
            str(definition.get("gtx_name") or "").rsplit(".", maxsplit=1)[-1],
            key,
            str(definition.get("display_name") or ""),
            str(definition.get("label") or ""),
        )
        raw_value: float | None = None
        key_token = parameter_token(key)
        for candidate in candidates:
            token = parameter_token(candidate)
            # For example, head "gain" is never an alias for cabinet "ir_gain".
            if token in lookup and (token == key_token or token not in stage_keys):
                raw_value = lookup[token]
                used_tokens.add(token)
                break

        minimum = safe_float(definition.get("min"), 0.0)
        maximum = safe_float(definition.get("max"), 1.0)
        pot_type = definition.get("pot_type")
        step = definition.get("step")
        if raw_value is None:
            raw_value = definition.get(
                "default_value",
                default_parameter_value(minimum, maximum, pot_type, step),
            )
        materialised[key] = coerce_parameter_value(raw_value, minimum, maximum, pot_type, step)

    for key, value in raw_parameters.items():
        token = parameter_token(key)
        # A legacy transport alias may have superseded a stale stored key.
        if token in used_tokens or token in stage_keys:
            continue
        materialised[key] = value

    return materialised


def _slug(value: str) -> str:
    '''Create one filesystem-safe token.'''
    cleaned = sub(r"[^a-zA-Z0-9]+", "-", str(value).strip().lower())
    cleaned = sub(r"-{2,}", "-", cleaned).strip("-")
    return cleaned or "item"


def _compact_metadata_for_storage(metadata: dict[str, Any], pedal_id: str) -> dict[str, Any]:
    '''Drop metadata fields that can be reconstructed from the pedal catalog.'''
    compact: dict[str, Any] = {}
    for key, value in metadata.items():
        if key in {"color", "enabled", "parameter_defs", *DERIVED_METADATA_KEYS}:
            continue
        if key == "source_id" and str(value or "").strip() == pedal_id:
            continue
        if key == "image_path" and Path(str(value or "")).name in STANDARD_AMP_IMAGE_NAMES:
            continue
        if key == "model_type" and str(value or "").strip() in {"", "Amp"}:
            continue
        if value is None or value == "" or value == [] or value == {}:
            continue
        compact[str(key)] = deepcopy(value)
    return compact


def _metadata_for_runtime(metadata: dict[str, Any], pedal_id: str) -> dict[str, Any]:
    '''Keep UI/runtime metadata while removing fields already on the pedal.'''
    output: dict[str, Any] = {}
    for key, value in metadata.items():
        if key in {"color", "enabled", "parameter_defs"}:
            continue
        if key == "source_id" and str(value or "").strip() == pedal_id:
            continue
        output[str(key)] = deepcopy(value)
    return output


@dataclass
class VirtualPedal(HoustonObject):
    '''HoustonObject-backed virtual pedal/effect entry.'''

    type: str = "virtual"
    id: str = ""
    color: str = DEFAULT_PEDAL_COLOR
    shape: str = "rounded"
    is_virtual: bool = True
    enabled: bool = True
    instance_id: str = ""
    parameters: dict[str, float] = field(default_factory=dict)
    parameter_defs: list[dict[str, Any]] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        super().__post_init__()
        self.id = str(self.id or "").strip() or _slug(self.name or "virtual")
        self.type = str(self.type or "virtual").strip().lower() or "virtual"
        self.color = normalise_hex_color(
            self.color or self.metadata.get("color"),
            CATEGORY_COLORS.get(self.type, DEFAULT_PEDAL_COLOR),
        )
        raw_shape = str(self.shape or "").strip()
        self.shape = raw_shape or ("rectangle" if self.type == "amp" else "")
        self.is_virtual = bool(self.is_virtual)
        self.enabled = bool(self.enabled)
        self.instance_id = str(self.instance_id or "").strip() or f"{self.id}-1"
        self.metadata = dict(self.metadata or {})
        self.extra = dict(self.extra or {})
        self.parameter_defs = normalise_parameter_definitions(
            self.parameter_defs or self.metadata.get("parameter_defs", [])
        )
        migrated = migrate_artemis_eq({"id": self.id, "name": self.name,
            "parameter_defs": self.parameter_defs, "parameters": self.parameters, "metadata": self.metadata})
        self.id, self.name = migrated["id"], migrated["name"]
        self.parameter_defs, self.parameters, self.metadata = migrated["parameter_defs"], migrated["parameters"], migrated["metadata"]
        self.parameter_defs, self.parameters, self.metadata = migrate_tempo_controls(
            self.parameter_defs, self.parameters, self.metadata
        )
        self.parameter_defs = refresh_modulation_definitions(self.parameter_defs)
        self.parameter_defs = refresh_delay_definitions(self.parameter_defs)
        self.parameters = repair_digital_delay_defaults(self.parameter_defs, self.parameters)
        self.parameters = materialise_parameters(
            _normalise_parameters(self.parameters),
            self.parameter_defs,
            split_amp=self.type == "amp",
        )
        self.metadata.setdefault("source_id", self.id)
        self.metadata.setdefault("color", self.color)
        self.metadata["enabled"] = bool(self.enabled)
        if self.parameter_defs:
            self.metadata.setdefault("parameter_defs", deepcopy(self.parameter_defs))

    @property
    def pedal_id(self) -> str:
        '''Compatibility alias for the persisted pedal identifier.'''
        return self.id

    @pedal_id.setter
    def pedal_id(self, value: str) -> None:
        self.id = str(value or "").strip()

    @property
    def effect_type(self) -> str:
        '''Compatibility alias for the effect category token.'''
        return self.type

    @effect_type.setter
    def effect_type(self, value: str) -> None:
        self.type = str(value or "").strip().lower() or "virtual"

    @classmethod
    def from_dict(cls, source: dict[str, Any], index: int = 0) -> "VirtualPedal":
        '''Build one VirtualPedal from legacy or HoustonObject-shaped data.'''
        payload = migrate_artemis_eq(source if isinstance(source, dict) else {})
        metadata = dict(payload.get("metadata", {})) if isinstance(payload.get("metadata"), dict) else {}
        pedal_id = str(payload.get("id") or payload.get("pedal_id") or metadata.get("source_id") or f"virtual-{index + 1}")
        raw_type = payload.get("effect_type", payload.get("type", "virtual"))
        if str(raw_type or "").strip().lower() in {"houstonobject", "virtualpedal"}:
            raw_type = payload.get("effect_type", metadata.get("type", "virtual"))
        resolved_type = str(raw_type or "virtual").strip().lower() or "virtual"
        name = str(payload.get("name") or "")
        if resolved_type in {"wah", "virtual"}:
            source_id = str(metadata.get("source_id") or pedal_id)
            wah = _WAH_BY_ID.get(source_id) or _WAH_BY_ID.get(pedal_id)
            if wah is None and (resolved_type == "wah" or source_id.startswith("virtual-")):
                wah = _WAH_BY_NAME.get(name.lower())
            if wah:
                resolved_type = "wah"
                metadata["source_id"] = wah["source_id"]
                if not name or name.lower() == wah["legacy_name"].lower():
                    name = wah["name"]
        color = normalise_hex_color(
            payload.get("color") or metadata.get("color"),
            CATEGORY_COLORS.get(resolved_type, DEFAULT_PEDAL_COLOR),
        )
        instance_raw = payload.get("instance_id", payload.get("instanceId"))
        instance_id = str(instance_raw).strip() if isinstance(instance_raw, str) else ""
        if not instance_id:
            instance_id = f"{pedal_id}-{index + 1}"

        metadata.setdefault("source_id", pedal_id)
        metadata.setdefault("color", color)

        parameter_defs = normalise_parameter_definitions(
            payload.get("parameter_defs", metadata.get("parameter_defs", []))
        )
        parameters = materialise_parameters(
            _normalise_parameters(payload.get("parameters", payload.get("params", {}))),
            parameter_defs,
            split_amp=resolved_type == "amp",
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
            "instance_id",
            "instanceId",
            "color",
            "shape",
            "is_virtual",
            "enabled",
            "parameters",
            "params",
            "parameter_defs",
            "metadata",
            "effect_type",
            "extra",
        }
        extra = {key: deepcopy(value) for key, value in payload.items() if key not in known_keys}
        if isinstance(payload.get("extra"), dict):
            extra.update(deepcopy(payload["extra"]))

        return cls(
            name=name or f"Virtual {index + 1}",
            creation_time=payload.get("creation_time"),
            last_save_time=payload.get("last_save_time"),
            type=resolved_type,
            path=payload.get("path", ""),
            c1=payload.get("c1", 0),
            c2=payload.get("c2", 0),
            data=payload.get("data", []),
            firm_data=payload.get("firm_data"),
            id=pedal_id,
            color=color,
            # Shape is catalog presentation data in schema 2.0.  An empty
            # value lets the board catalog restore legacy effects; amps have
            # one invariant rectangular presentation even without a match.
            shape=(
                str(payload.get("shape") or "")
                if "shape" in payload
                else ("rectangle" if resolved_type == "amp" else "")
            ),
            is_virtual=bool(payload.get("is_virtual", True)),
            enabled=bool(payload.get("enabled", metadata.get("enabled", True))),
            instance_id=instance_id,
            parameters=parameters,
            parameter_defs=parameter_defs,
            metadata=metadata,
            extra=extra,
        )

    def to_dict(self) -> dict[str, Any]:
        '''Serialise this object as a compact schema 2.0 document.'''
        payload = self.to_storage_dict()
        payload["schema_version"] = CURRENT_SCHEMA_VERSION
        if self.path:
            payload["path"] = self.path
        return payload

    def to_storage_dict(self) -> dict[str, Any]:
        '''Serialise only state that cannot be reconstructed at load time.'''
        payload = {
            str(key): deepcopy(value)
            for key, value in self.extra.items()
            if key not in {"shape", "is_virtual", "parameter_defs", "effect_type",
                           "_runtime_prepared_amp_modules", "_runtime_song_amp_enabled", "_runtime_song_stage_enabled"}
            and value is not None
            and value != ""
            and value != []
            and value != {}
        }
        payload.update(
            {
                "id": self.id,
                "name": self.name,
                "type": self.type,
                "color": self.color,
                "instance_id": self.instance_id,
            }
        )
        if not self.extra.get("_runtime_song_amp_enabled", self.enabled):
            payload["enabled"] = False
        if self.parameters:
            payload["parameters"] = dict(self.parameters)
        metadata = _compact_metadata_for_storage(self.metadata, self.id)
        for stage, enabled in self.extra.get("_runtime_song_stage_enabled", {}).items():
            metadata["amp_stage_config"][stage]["enabled"] = enabled
        if metadata:
            payload["metadata"] = metadata
        return payload

    def to_legacy_dict(self) -> dict[str, Any]:
        '''Serialise this object in the original Pytarix runtime shape.'''
        payload = dict(self.extra)
        metadata = _metadata_for_runtime(self.metadata, self.id)
        payload.update(
            {
                "id": self.id,
                "name": self.name,
                "type": self.type,
                "color": self.color,
                "enabled": bool(self.enabled),
                "instance_id": self.instance_id,
            }
        )
        if self.shape:
            payload["shape"] = self.shape
        if self.parameters:
            payload["parameters"] = dict(self.parameters)
        if metadata:
            payload["metadata"] = metadata
        return payload

    def set_parameter(self, parameter_name: str, value: Any) -> float | None:
        '''Update one named parameter using this pedal's definitions.'''
        needle = parameter_token(parameter_name)
        if not needle:
            return None

        for definition in self.parameter_defs:
            candidates = (
                str(definition.get("key") or ""),
                str(definition.get("display_name") or ""),
                str(definition.get("label") or ""),
                str(definition.get("gtx_name") or ""),
                str(definition.get("gtx_name") or "").split(".")[-1],
            )
            if not any(parameter_token(candidate) == needle for candidate in candidates):
                continue

            minimum = safe_float(definition.get("min"), 0.0)
            maximum = safe_float(definition.get("max"), 1.0)
            coerced = coerce_parameter_value(
                value,
                minimum,
                maximum,
                definition.get("pot_type"),
                definition.get("step"),
            )
            self.parameters[str(definition.get("key"))] = coerced
            return coerced
        return None
